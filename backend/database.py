import json, sqlite3, secrets
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any
from config import DATABASE_PATH

def connect():
    c=sqlite3.connect(DATABASE_PATH, timeout=30); c.row_factory=sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON"); return c

def now(): return datetime.now(timezone.utc).isoformat(timespec="seconds")

def init_db():
    Path(DATABASE_PATH).parent.mkdir(parents=True, exist_ok=True)
    with connect() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript("""
        CREATE TABLE IF NOT EXISTS users(
          id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('teacher','student')),
          approved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS groups_table(
          id INTEGER PRIMARY KEY, teacher_id INTEGER NOT NULL REFERENCES users(id),
          name TEXT NOT NULL, join_code TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS group_members(
          group_id INTEGER REFERENCES groups_table(id) ON DELETE CASCADE,
          student_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
          PRIMARY KEY(group_id, student_id)
        );
        CREATE TABLE IF NOT EXISTS sessions(
          token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS submissions(
          id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
          report_filename TEXT NOT NULL, guide_filename TEXT, report_path TEXT NOT NULL,
          guide_path TEXT, question TEXT, status TEXT NOT NULL, result_json TEXT, error_text TEXT,
          user_id INTEGER REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS feedback(
          id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, text TEXT NOT NULL
        );
        """)
        cols={r['name'] for r in c.execute("PRAGMA table_info(submissions)")}
        if 'user_id' not in cols: c.execute("ALTER TABLE submissions ADD COLUMN user_id INTEGER REFERENCES users(id)")
        if 'group_id' not in cols: c.execute("ALTER TABLE submissions ADD COLUMN group_id INTEGER REFERENCES groups_table(id)")

def hash_password(password):
    import hashlib, os
    salt=os.urandom(16)
    digest=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,310000)
    return salt.hex()+':'+digest.hex()

def verify_password(password, encoded):
    import hashlib, hmac
    try:
        salt, expected=encoded.split(':')
        actual=hashlib.pbkdf2_hmac('sha256',password.encode(),bytes.fromhex(salt),310000).hex()
        return hmac.compare_digest(actual,expected)
    except Exception: return False

def create_user(username, full_name, password, role='student', approved=False):
    with connect() as c:
        cur=c.execute("INSERT INTO users(username,full_name,password_hash,role,approved,created_at) VALUES(?,?,?,?,?,?)",
          (username.lower().strip(),full_name.strip(),hash_password(password),role,int(approved),now()))
        return cur.lastrowid

def create_session(user_id):
    token=secrets.token_urlsafe(36); expires=(datetime.now(timezone.utc)+timedelta(days=14)).isoformat()
    with connect() as c: c.execute("INSERT INTO sessions VALUES(?,?,?)",(token,user_id,expires))
    return token

def get_user_by_token(token):
    if not token:return None
    with connect() as c:
        r=c.execute("""SELECT u.id,u.username,u.full_name,u.role,u.approved FROM users u
          JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires_at>?""",(token,now())).fetchone()
    return dict(r) if r else None

def delete_session(token):
    with connect() as c: c.execute("DELETE FROM sessions WHERE token=?",(token,))

def create_group(teacher_id,name):
    code=secrets.token_urlsafe(6)[:8].upper()
    with connect() as c:
        cur=c.execute("INSERT INTO groups_table(teacher_id,name,join_code,created_at) VALUES(?,?,?,?)",(teacher_id,name,code,now()))
        return {"id":cur.lastrowid,"name":name,"join_code":code}

def join_group(student_id,code):
    with connect() as c:
        g=c.execute("SELECT id FROM groups_table WHERE join_code=?",(code.upper().strip(),)).fetchone()
        if not g: raise ValueError("Группа с таким кодом не найдена.")
        c.execute("INSERT INTO group_members(group_id,student_id,status,created_at) VALUES(?,?, 'pending',?) ON CONFLICT(group_id,student_id) DO UPDATE SET status='pending'",
                  (g['id'],student_id,now()))

def list_groups(teacher_id):
    with connect() as c:
        return [dict(r) for r in c.execute("""SELECT g.*, (SELECT COUNT(*) FROM group_members m WHERE m.group_id=g.id AND m.status='approved') student_count
        FROM groups_table g WHERE teacher_id=? ORDER BY id DESC""",(teacher_id,))]

def teacher_students(teacher_id):
    with connect() as c:
        return [dict(r) for r in c.execute("""SELECT u.id,u.username,u.full_name,u.approved,g.name group_name,m.status membership_status
        FROM users u JOIN group_members m ON m.student_id=u.id JOIN groups_table g ON g.id=m.group_id
        WHERE g.teacher_id=? ORDER BY m.status,u.full_name""",(teacher_id,))]

def approve_student(teacher_id,student_id,approve=True):
    with connect() as c:
        c.execute("""UPDATE users SET approved=? WHERE id=? AND role='student' AND EXISTS(
          SELECT 1 FROM group_members m JOIN groups_table g ON g.id=m.group_id
          WHERE m.student_id=users.id AND g.teacher_id=?)""",(int(approve),student_id,teacher_id))
        if approve:
            c.execute("""UPDATE group_members SET status='approved' WHERE student_id=? AND group_id IN
              (SELECT id FROM groups_table WHERE teacher_id=?)""",(student_id,teacher_id))
        else:
            c.execute("""UPDATE group_members SET status='rejected' WHERE student_id=? AND group_id IN
              (SELECT id FROM groups_table WHERE teacher_id=?)""",(student_id,teacher_id))

def student_groups(student_id):
    with connect() as c:
        return [dict(r) for r in c.execute("""SELECT g.id,g.name,g.join_code,g.teacher_id,u.full_name teacher_name,m.status FROM group_members m
          JOIN groups_table g ON g.id=m.group_id JOIN users u ON u.id=g.teacher_id WHERE m.student_id=? ORDER BY g.name""",(student_id,))]

def create_submission(report_filename,guide_filename,report_path,guide_path,question,user_id=None,group_id=None):
    with connect() as c:
        cur=c.execute("""INSERT INTO submissions(created_at,report_filename,guide_filename,report_path,guide_path,question,status,user_id,group_id)
        VALUES(?,?,?,?,?,?,'processing',?,?)""",(now(),report_filename,guide_filename,report_path,guide_path,question,user_id,group_id))
        return cur.lastrowid

def finish_submission(sid,result):
    with connect() as c:c.execute("UPDATE submissions SET status='completed',result_json=?,error_text=NULL WHERE id=?",(json.dumps(result,ensure_ascii=False),sid))
def fail_submission(sid,error):
    with connect() as c:c.execute("UPDATE submissions SET status='error',error_text=? WHERE id=?",(error[:4000],sid))
def add_feedback(text):
    with connect() as c:
        cur=c.execute("INSERT INTO feedback(created_at,text) VALUES(?,?)",(now(),text)); return cur.lastrowid

def get_submission(sid):
    with connect() as c:r=c.execute("SELECT * FROM submissions WHERE id=?",(sid,)).fetchone()
    if not r:return None
    d=dict(r)
    if d.get('result_json'):d['result']=json.loads(d.pop('result_json'))
    else:d.pop('result_json',None)
    d.pop('report_path',None);d.pop('guide_path',None)
    return d

def list_submissions(user):
    with connect() as c:
        if user['role']=='teacher':
            rows=c.execute("""SELECT s.id,s.created_at,s.report_filename,s.status,s.user_id,u.full_name student_name,g.name group_name
              FROM submissions s JOIN users u ON u.id=s.user_id
              JOIN groups_table g ON g.id=s.group_id
              WHERE g.teacher_id=? ORDER BY s.id DESC""",(user['id'],)).fetchall()
        else:
            rows=c.execute("""SELECT s.id,s.created_at,s.report_filename,s.status,s.user_id,g.name group_name
              FROM submissions s LEFT JOIN groups_table g ON g.id=s.group_id
              WHERE s.user_id=? ORDER BY s.id DESC""",(user['id'],)).fetchall()
    return [dict(r) for r in rows]

def student_can_submit_to_group(student_id, group_id):
    with connect() as c:
        return c.execute("""SELECT 1 FROM group_members m JOIN groups_table g ON g.id=m.group_id
          WHERE m.student_id=? AND m.group_id=? AND m.status='approved'""",(student_id,group_id)).fetchone() is not None

def get_submission_for_user(sid,user):
    d=get_submission(sid)
    if not d:return None
    if user['role']=='student' and d['user_id']!=user['id']:return None
    if user['role']=='teacher':
        with connect() as c:
            ok=c.execute("SELECT 1 FROM groups_table WHERE id=? AND teacher_id=?",(d.get('group_id'),user['id'])).fetchone()
        if not ok:return None
    return d
