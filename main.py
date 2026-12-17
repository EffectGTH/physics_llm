from pathlib import Path
from uuid import uuid4
import logging, threading, webbrowser, argparse, getpass, base64
from io import BytesIO
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from config import ALLOWED_EXTENSIONS, BASE_DIR, MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_MB, STATIC_DIR, UPLOADS_DIR, MODEL, NUM_CTX
from backend.analyzer import analyze
from backend.document_parser import extract_images
from backend.database import (init_db, create_user, verify_password, create_session, get_user_by_token,
 delete_session, create_group, join_group, list_groups, teacher_students, approve_student,
 student_groups, create_submission, finish_submission, fail_submission, add_feedback,
 list_submissions, get_submission_for_user, student_can_submit_to_group)
logging.basicConfig(level=logging.INFO); logger=logging.getLogger("physics-lab-checker")
app=FastAPI(title="Проверка лабораторных работ по физике",version="0.2.0")
app.mount("/static",StaticFiles(directory=STATIC_DIR),name="static")
@app.on_event("startup")
def startup(): init_db()
def current_user(request:Request):
    user=get_user_by_token(request.cookies.get("session"))
    if not user: raise HTTPException(401,"Войдите в аккаунт.")
    return user
def require_role(request,role):
    u=current_user(request)
    if u["role"]!=role: raise HTTPException(403,"Недостаточно прав.")
    return u
@app.get("/",include_in_schema=False)
def index():return FileResponse(STATIC_DIR/"index.html")

# Отдельные адреса для двух минималистичных экранов авторизации.
@app.get("/login", include_in_schema=False)
def login_page():
    return FileResponse(STATIC_DIR / "index.html")

@app.get("/register", include_in_schema=False)
def register_page():
    return FileResponse(STATIC_DIR / "index.html")

@app.get("/feedback",include_in_schema=False)
def feedback_page():return FileResponse(STATIC_DIR/"feedback.html")
@app.get("/api/health")
def health():return {"status":"ok","model":MODEL,"num_ctx":NUM_CTX}
@app.post("/api/register")
def register(payload:dict):
    username=str(payload.get("username","")).strip().lower(); name=str(payload.get("full_name","")).strip(); password=str(payload.get("password",""))
    if not username or len(username)<3 or len(username)>40:raise HTTPException(400,"Логин должен содержать от 3 до 40 символов.")
    if not name or len(name)>100:raise HTTPException(400,"Укажите имя (до 100 символов).")
    if len(password)<8:raise HTTPException(400,"Пароль должен содержать не менее 8 символов.")
    try: uid=create_user(username,name,password,'student',False)
    except Exception as e:
        if "UNIQUE" in str(e):raise HTTPException(409,"Такой логин уже занят.")
        raise
    return {"status":"registered","message":"Аккаунт создан. Войдите и отправьте заявку на вступление в группу преподавателя."}
@app.post("/api/login")
def login(payload:dict):
    username=str(payload.get("username","")).strip().lower(); password=str(payload.get("password",""))
    from backend.database import connect
    with connect() as c:r=c.execute("SELECT * FROM users WHERE username=?",(username,)).fetchone()
    if not r or not verify_password(password,r["password_hash"]):raise HTTPException(401,"Неверный логин или пароль.")
    token=create_session(r["id"])
    from fastapi.responses import JSONResponse
    response=JSONResponse({"user":{"id":r["id"],"username":r["username"],"full_name":r["full_name"],"role":r["role"],"approved":bool(r["approved"])}})
    response.set_cookie("session",token,httponly=True,samesite="lax",max_age=1209600)
    return response
@app.post("/api/logout")
def logout(request:Request):
    delete_session(request.cookies.get("session"));from fastapi.responses import JSONResponse
    response=JSONResponse({"status":"ok"});response.delete_cookie("session");return response
@app.get("/api/me")
def me(request:Request):
    u=current_user(request);return {"user":u}
@app.post("/api/groups")
def groups_create(request:Request,payload:dict):
    u=require_role(request,'teacher');name=str(payload.get("name","")).strip()
    if not name or len(name)>100:raise HTTPException(400,"Введите название группы.")
    return create_group(u["id"],name)
@app.get("/api/groups")
def groups_get(request:Request):
    u=current_user(request)
    return {"groups":list_groups(u["id"]) if u["role"]=='teacher' else student_groups(u["id"])}
@app.post("/api/groups/join")
def groups_join(request:Request,payload:dict):
    u=require_role(request,'student')
    try:join_group(u["id"],str(payload.get("code","")))
    except ValueError as e:raise HTTPException(404,str(e))
    return {"status":"pending","message":"Заявка отправлена преподавателю."}
@app.get("/api/teacher/students")
def students_get(request:Request):
    u=require_role(request,'teacher');return {"students":teacher_students(u["id"])}
@app.post("/api/teacher/students/{student_id}/approve")
def students_approve(student_id:int,request:Request,payload:dict):
    u=require_role(request,'teacher');approve_student(u["id"],student_id,bool(payload.get("approve",True)));return {"status":"ok"}
async def save_upload(upload:UploadFile,role:str):
    raw=(upload.filename or f"{role}.bin").replace("\\\\","/");name=raw.rsplit("/",1)[-1];ext=Path(name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:raise HTTPException(400,"Разрешены DOCX, PDF и TXT.")
    data=await upload.read(MAX_FILE_SIZE_BYTES+1)
    if not data:raise HTTPException(400,f"Файл {name} пуст.")
    if len(data)>MAX_FILE_SIZE_BYTES:raise HTTPException(413,f"Файл превышает {MAX_FILE_SIZE_MB} МБ.")
    path=UPLOADS_DIR/f"{uuid4().hex}_{role}{ext}";path.write_bytes(data);return path,name
@app.post("/api/analyze")
async def analyze_endpoint(request:Request,report_file:UploadFile=File(...),guide_file:UploadFile|None=File(default=None),question_files:list[UploadFile]|None=File(default=None),question:str=Form(default=""),group_id:int=Form(...)):
    u=current_user(request)
    if u['role']=='student' and not u['approved']:raise HTTPException(403,"Ваш аккаунт ещё не подтверждён преподавателем.")
    if u['role']!='student':raise HTTPException(403,"Проверку может отправить только студент.")
    if not student_can_submit_to_group(u['id'],group_id):raise HTTPException(403,"Выберите подтверждённую группу, к которой вы прикреплены.")
    rp=gp=None;sid=None
    try:
        rp,rname=await save_upload(report_file,'report');gname=None
        if guide_file and guide_file.filename:gp,gname=await save_upload(guide_file,'guide')
        from backend.document_parser import extract_file
        from backend.database import create_submission
        sid=create_submission(rname,gname,str(rp),str(gp) if gp else None,question.strip(),u['id'],group_id)
        rt=extract_file(rp);gt=extract_file(gp) if gp else None
        image_data=await run_in_threadpool(extract_images,rp)
        # Изображения, приложенные к дополнительному вопросу, анализируются вместе с иллюстрациями отчёта.
        attached_images=[]
        files=question_files or []
        if len(files)>5:
            raise HTTPException(400,"Можно прикрепить не более 5 изображений к дополнительному вопросу.")
        for image_file in files:
            if not image_file.filename:
                continue
            ext=Path(image_file.filename).suffix.lower()
            if ext not in {".png", ".jpg", ".jpeg", ".webp"}:
                raise HTTPException(400,"К дополнительному вопросу можно прикреплять только PNG, JPG или WEBP.")
            raw=await image_file.read(10*1024*1024+1)
            if not raw:
                raise HTTPException(400,f"Изображение {image_file.filename} пустое.")
            if len(raw)>10*1024*1024:
                raise HTTPException(413,f"Изображение {image_file.filename} превышает 10 МБ.")
            try:
                from PIL import Image
                im=Image.open(BytesIO(raw)).convert("RGB")
                im.thumbnail((1600,1600))
                buf=BytesIO(); im.save(buf,format="JPEG",quality=88,optimize=True)
                attached_images.append(base64.b64encode(buf.getvalue()).decode("ascii"))
            except Exception:
                raise HTTPException(400,f"Не удалось прочитать изображение {image_file.filename}.")
        image_data=(image_data or [])+attached_images
        if attached_images:
            question=(question or "").strip()+f"\n\nК дополнительному вопросу приложено изображений: {len(attached_images)}. Проанализируй их содержимое и учти при ответе на вопрос пользователя."
        if not rt.strip() and image_data:
            rt="Текстовый слой отсутствует. Проанализируй лабораторную работу по изображениям страниц документа."
        result=await run_in_threadpool(analyze,rt,gt,question,image_data)
        finish_submission(sid,result);return {"id":sid,"status":"completed","result":result}
    except HTTPException:raise
    except Exception as e:
        if sid:fail_submission(sid,str(e))
        logger.exception("Ошибка анализа");raise HTTPException(500,str(e))
    finally:
        await report_file.close()
        if guide_file:await guide_file.close()
        for image_file in (question_files or []):
            await image_file.close()
@app.get("/api/submissions")
def submissions(request:Request):
    u=current_user(request)
    if u['role']=='student' and not u['approved']:return {"submissions":[]}
    return {"submissions":list_submissions(u)}
@app.get("/api/results/{sid}")
def result(sid:int,request:Request):
    d=get_submission_for_user(sid,current_user(request))
    if not d:raise HTTPException(404,"Результат не найден или нет доступа.")
    return d
@app.post("/api/feedback")
def feedback(payload:dict):
    text=str(payload.get("text","")).strip()
    if not text or len(text)>5000:raise HTTPException(400,"Введите отзыв (до 5000 символов).")
    return {"status":"saved","id":add_feedback(text)}
if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--create-teacher",action="store_true");args=parser.parse_args()
    init_db()
    if args.create_teacher:
        username=input("Логин преподавателя: ").strip();name=input("ФИО преподавателя: ").strip();password=getpass.getpass("Пароль (минимум 8 символов): ")
        if len(password)<8:raise SystemExit("Пароль слишком короткий.")
        try:create_user(username,name,password,'teacher',True);print("Аккаунт преподавателя создан.")
        except Exception as e:print(f"Не удалось создать аккаунт: {e}")
    else:
        print("Сервис: http://127.0.0.1:8000");threading.Timer(1.0,lambda:webbrowser.open("http://127.0.0.1:8000")).start()
        uvicorn.run(app,host="127.0.0.1",port=8000,log_level="info")
