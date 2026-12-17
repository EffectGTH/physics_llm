const $=s=>document.querySelector(s), app=$('#app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{...(opts.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(opts.headers||{})}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.detail||'Ошибка запроса');return d}
function jsonBody(obj){return {method:'POST',body:JSON.stringify(obj)}}
function showAuth(){
 const isRegister=location.pathname==='/register';
 document.body.classList.add('auth-page');
 document.body.classList.toggle('auth-register',isRegister);
 const registered=new URLSearchParams(location.search).get('registered')==='1';
 app.innerHTML=`<main class="auth-layout">
   <section class="auth-panel" aria-label="${isRegister?'Создание аккаунта':'Вход'}">
     ${isRegister?`
       <form id="register-form" class="auth-form">
         <label>Имя и фамилия<input name="full_name" required autocomplete="name" placeholder="Иван Иванов"></label>
         <label>Логин<input name="username" required minlength="3" maxlength="40" autocomplete="username" placeholder="Логин"></label>
         <label>Пароль<input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="Не менее 8 символов"></label>
         <button class="primary auth-submit" type="submit">Создать аккаунт</button>
       </form>
       <p class="auth-switch">Уже есть аккаунт? <a href="/login">Войти</a></p>
     `:`
       <form id="login-form" class="auth-form">
         <label>Логин<input name="username" required autocomplete="username" placeholder="Логин"></label>
         <label>Пароль<input name="password" type="password" required autocomplete="current-password" placeholder="Пароль"></label>
         <button class="primary auth-submit" type="submit">Войти</button>
       </form>
       <p class="auth-switch">Нет аккаунта? <a href="/register">Создать аккаунт</a></p>
     `}
     <div id="auth-message" class="auth-message" aria-live="polite">${registered?'Аккаунт создан. Теперь войдите.':''}</div>
   </section>
 </main>`;
 wireAuth(isRegister);
}
function wireAuth(isRegister){
 if(isRegister){
   $('#register-form').onsubmit=async e=>{
     e.preventDefault();
     const button=e.target.querySelector('button');
     button.disabled=true;
     try{
       const d=await api('/api/register',jsonBody(Object.fromEntries(new FormData(e.target))));
       window.location.href='/login?registered=1';
     }catch(x){$('#auth-message').textContent=x.message;button.disabled=false;}
   };
 }else{
   $('#login-form').onsubmit=async e=>{
     e.preventDefault();
     const button=e.target.querySelector('button');
     button.disabled=true;
     try{await api('/api/login',jsonBody(Object.fromEntries(new FormData(e.target))));await loadApp();}
     catch(x){$('#auth-message').textContent=x.message;button.disabled=false;}
   };
 }
}
function shell(user,content){$('#header-user').innerHTML=`<span class="user-chip">${esc(user.full_name)} · ${user.role==='teacher'?'Преподаватель':'Студент'}</span><button class="ghost" id="logout">Выйти</button>`;$('#logout').onclick=async()=>{await api('/api/logout',{method:'POST'});showAuth()};app.innerHTML=content}
async function loadApp(){let d;try{d=await api('/api/me')}catch{showAuth();return}const u=d.user; if(u.role==='teacher')return teacherHome(u);studentHome(u)}
function nav(title,sub){return `<div class="page-head"><div><div class="eyebrow">ЛИЧНЫЙ КАБИНЕТ</div><h1>${title}</h1><p class="muted">${sub}</p></div><a class="button-link" href="/feedback">Оставить отзыв ↗</a></div>`}
async function studentHome(u){
 const approved=u.approved;let groups=await api('/api/groups'),hist=await api('/api/submissions');
 shell(u,`${nav('Мои лабораторные','Загружайте отчёты и отслеживайте результаты проверок.')}${!approved?`<div class="notice"><b>Аккаунт ожидает подтверждения</b><p>Введите код группы, который выдал преподаватель. После отправки заявки преподаватель должен её одобрить.</p><form id="join-form" class="inline-form"><input name="code" placeholder="Код группы" required><button class="primary">Отправить заявку</button></form><div id="join-msg" class="message"></div></div>`:''}<div class="grid-main"><section class="card"><h2>Новая проверка</h2><p class="muted">Отчёт обязателен. Методичку можно приложить дополнительно.</p><form id="analysis-form"><label>Команда преподавателя *<select name="group_id" required><option value="">Выберите команду</option>${groups.groups.filter(g=>g.status==='approved').map(g=>`<option value="${g.id}">${esc(g.name)} — ${esc(g.teacher_name||'Преподаватель')}</option>`).join('')}</select></label><label>Отчёт лабораторной работы *<input name="report_file" type="file" accept=".docx,.pdf,.txt" required><span class="file-selection"><small class="muted" data-file-name="report_file">Файл не выбран</small><button class="text-btn" type="button" data-clear-file="report_file" hidden>Убрать файл</button></span></label><label>Методичка (необязательно)<input name="guide_file" type="file" accept=".docx,.pdf,.txt"><span class="file-selection"><small class="muted" data-file-name="guide_file">Файл не выбран</small><button class="text-btn" type="button" data-clear-file="guide_file" hidden>Убрать файл</button></span></label><label>Дополнительный вопрос<textarea name="question" rows="3" placeholder="Например, отдельно проверьте расчёт погрешности"></textarea></label><label>Изображения к дополнительному вопросу (необязательно)<input name="question_files" type="file" accept="image/png,image/jpeg,image/webp" multiple><span class="file-selection"><small class="muted" data-file-name="question_files">Файлы не выбраны</small><button class="text-btn" type="button" data-clear-file="question_files" hidden>Убрать изображения</button></span><small class="muted">До 5 изображений, PNG, JPG или WEBP; до 10 МБ каждое.</small></label><button class="primary wide" ${!approved?'disabled':''}>Запустить проверку</button><div id="analysis-status" class="message"></div></form></section><section class="card"><h2>Мои группы</h2>${groups.groups.length?groups.groups.map(g=>`<div class="list-row"><b>${esc(g.name)}</b><span class="pill ${g.status==='approved'?'good':'wait'}">${g.status==='approved'?'Подтверждена':g.status==='rejected'?'Отклонена':'Ожидает'}</span></div>`).join(''):'<p class="muted">Вы ещё не отправили заявку в группу.</p>'}</section></div><section class="card"><div class="section-title"><h2>История проверок</h2><span class="muted">${hist.submissions.length} записей</span></div><div id="history">${historyRows(hist.submissions)}</div></section><div id="result-view"></div>`);
 wireFilePickers('#analysis-form');
 if($('#join-form'))$('#join-form').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/groups/join',jsonBody({code:new FormData(e.target).get('code')}));$('#join-msg').textContent=d.message;loadApp()}catch(x){$('#join-msg').textContent=x.message}};
 $('#analysis-form').onsubmit=async e=>{e.preventDefault();const fd=new FormData(e.target);const b=e.target.querySelector('button');b.disabled=true;$('#analysis-status').textContent='Модель анализирует работу. Это может занять несколько минут…';try{const d=await api('/api/analyze',{method:'POST',body:fd});$('#analysis-status').textContent=`Проверка №${d.id} завершена`;renderResult(d.result,d.id,'#result-view');}catch(x){$('#analysis-status').textContent=x.message}finally{b.disabled=!u.approved}};
 wireHistory();
}
function wireFilePickers(formSelector){
 const form=$(formSelector);
 if(!form)return;
 ['report_file','guide_file','question_files'].forEach(name=>{
   const input=form.querySelector(`input[name="${name}"]`);
   const status=form.querySelector(`[data-file-name="${name}"]`);
   const clear=form.querySelector(`[data-clear-file="${name}"]`);
   if(!input||!status||!clear)return;
   const update=()=>{
     const files=Array.from(input.files||[]);
     status.textContent=files.length?files.map(f=>f.name).join(', '):(name==='question_files'?'Файлы не выбраны':'Файл не выбран');
     clear.hidden=!files.length;
   };
   input.addEventListener('change',update);
   clear.addEventListener('click',()=>{input.value='';update();input.focus();});
   update();
 });
}
function historyRows(rows){if(!rows.length)return '<p class="muted">История пока пуста.</p>';return rows.map(r=>`<div class="history-row"><div><b>${esc(r.report_filename)}</b><small>${new Date(r.created_at).toLocaleString('ru-RU')}${r.group_name?` · ${esc(r.group_name)}`:''}</small></div><span class="pill ${r.status==='completed'?'good':'wait'}">${r.status==='completed'?'Готово':r.status==='error'?'Ошибка':'В обработке'}</span>${r.status==='completed'?`<button class="text-btn" data-result="${r.id}">Открыть результат →</button>`:''}</div>`).join('')}
function wireHistory(){document.querySelectorAll('[data-result]').forEach(b=>b.onclick=async()=>{try{const d=await api('/api/results/'+b.dataset.result);renderResult(d.result,d.id,'#result-view')}catch(e){alert(e.message)}})}
function renderResult(r,id,target){const overview=r.document_overview||{},tasks=r.task_inventory||[],criteria=r.generated_criteria||[],findings=r.findings||[],rating=r.rating||{};const score=Math.max(0,Math.min(100,Number(rating.score)||0));const statusType=t=>t==='ошибка'?'bad':t==='возможная ошибка'?'warn':t==='замечание'?'info':'neutral';const statusLabel=t=>t==='ошибка'?'Ошибка':t==='возможная ошибка'?'Возможная ошибка':t==='замечание'?'Замечание':t==='невозможно проверить'?'Не проверено':t;
 $(target).innerHTML=`<section class="result-block"><div class="section-title"><div><div class="eyebrow">ПРОВЕРКА №${id}</div><h2>${esc(overview.subject||'Результат анализа')}</h2></div><span class="pill good">Анализ завершён</span></div><div class="score-panel"><div class="score-top"><div><small>КОРРЕКТНОСТЬ РАБОТЫ</small><div class="score-value">${score}<span>/100</span></div><b>${esc(rating.label||'Ориентировочная оценка')}</b></div><div class="score-circle" style="--score:${score}%"><span>${score}%</span></div></div><div class="score-track"><i style="width:${score}%"></i></div><p>${esc(rating.explanation||'Оценка сформирована по результатам анализа доступных материалов.')}</p>${rating.limitations?`<small class="muted">Ограничения оценки: ${esc(rating.limitations)}</small>`:''}</div><div class="overview-grid"><div><small>ЦЕЛЬ</small><p>${esc(overview.goal||'Не указана')}</p></div><div><small>МЕТОД</small><p>${esc(overview.method||'Не указан')}</p></div></div><p class="muted">${esc(overview.summary||'')}</p><h3>Проверка заданий</h3>${tasks.length?tasks.map((t,i)=>`<article class="criterion"><div class="criterion-num">${i+1}</div><div><b>${esc(t.task||'Задание')}</b><p>${esc(t.evidence||'')}</p><span class="pill ${t.status==='выполнено'?'good':t.status==='не выполнено'?'bad':'wait'}">${esc(t.status||'Статус не указан')}</span><p>${esc(t.explanation||'')}</p></div></article>`).join(''):'<p class="muted">Перечень заданий не сформирован.</p>'}<h3>Критерии проверки</h3>${criteria.length?criteria.map((c,i)=>`<article class="criterion"><div class="criterion-num">${i+1}</div><div><b>${esc(c.criterion)}</b><p>${esc(c.reason)}</p><span class="pill ${c.applicable?'good':'wait'}">${c.applicable?'Применим':'Не применим'}</span>${c.max_score?`<div class="criterion-score"><span>Баллы по критерию</span><b>${Number(c.score)||0} / ${Number(c.max_score)||0}</b></div>`:''}</div></article>`).join(''):'<p class="muted">Критерии не сформированы.</p>'}<h3>Замечания и ошибки <span class="count">${findings.length}</span></h3>${findings.length?findings.map(f=>`<article class="finding ${statusType(f.type)}"><div class="finding-head"><b>${esc(f.location||'Фрагмент отчёта')}</b><span class="pill ${statusType(f.type)}">${statusLabel(f.type)}</span></div><p><b>Данные:</b> ${esc(f.evidence)}</p><p>${esc(f.explanation)}</p>${f.recommendation?`<div class="recommendation"><b>Рекомендация:</b> ${esc(f.recommendation)}</div>`:''}</article>`).join(''):'<div class="empty-good">Явных замечаний не выявлено по доступным данным.</div>'}<div class="two-col"><div><h3>Что выполнено хорошо</h3>${(r.positive_observations||[]).length?`<ul>${r.positive_observations.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'<p class="muted">Нет отдельных наблюдений.</p>'}</div><div><h3>Ограничения анализа</h3>${(r.limitations||[]).length?`<ul>${r.limitations.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'<p class="muted">Не указаны.</p>'}</div></div><div class="conclusion"><small>ОБЩИЙ ВЫВОД · УВЕРЕННОСТЬ: ${esc(r.confidence||'не указана')}</small><p>${esc(r.overall_conclusion||'')}</p></div></section>`}
async function teacherHome(u){const [g,s,h]=await Promise.all([api('/api/groups'),api('/api/teacher/students'),api('/api/submissions')]);shell(u,`${nav('Панель преподавателя','Управляйте группами, подтверждайте студентов и просматривайте проверки.') }<div class="grid-main"><section class="card"><h2>Создать группу</h2><form id="create-group"><label>Название группы<input name="name" required placeholder="Например, Физика · 10А"></label><button class="primary">Создать группу</button><div id="group-msg" class="message"></div></form><h3>Мои группы</h3>${g.groups.map(x=>`<div class="list-row"><b>${esc(x.name)}</b><span class="code">${esc(x.join_code)}</span></div>`).join('')||'<p class="muted">Групп пока нет.</p>'}</section><section class="card"><h2>Заявки и студенты</h2><div id="students-list">${s.students.map(x=>`<div class="student-row"><div><b>${esc(x.full_name)}</b><small>${esc(x.username)} · ${esc(x.group_name)}</small></div>${x.membership_status==='pending'?`<div class="student-actions"><button class="mini primary" data-approve="${x.id}" data-value="true">Принять</button><button class="mini ghost" data-approve="${x.id}" data-value="false">Отклонить</button></div>`:`<span class="pill good">Подтверждён</span>`}</div>`).join('')||'<p class="muted">Пока нет заявок и студентов.</p>'}</div></section></div><section class="card"><div class="section-title"><h2>Проверки студентов</h2><span class="muted">${h.submissions.length} записей</span></div><div id="history">${historyRows(h.submissions)}</div><div id="result-view"></div></section>`);
 $('#create-group').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/groups',jsonBody({name:new FormData(e.target).get('name')}));$('#group-msg').textContent=`Группа создана. Код для студентов: ${d.join_code}`;loadApp()}catch(x){$('#group-msg').textContent=x.message}};
 document.querySelectorAll('[data-approve]').forEach(b=>b.onclick=async()=>{try{await api('/api/teacher/students/'+b.dataset.approve+'/approve',jsonBody({approve:b.dataset.value==='true'}));loadApp()}catch(e){alert(e.message)}});wireHistory()
}
(async()=>{try{await api('/api/me');await loadApp()}catch{showAuth()}})();
