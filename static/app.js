const $ = (selector, root = document) => root.querySelector(selector);
const app = $('#app');

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  let data = {};
  try { data = await response.json(); } catch { /* empty response */ }
  if (!response.ok) throw new Error(data.detail || 'Не удалось выполнить запрос.');
  return data;
}

const jsonBody = (data) => ({ method: 'POST', body: JSON.stringify(data) });

function showAuth(isRegister = location.pathname === '/register', message = '') {
  app.innerHTML = `
    <section class="auth-screen">
      <form class="auth-form" id="auth-form">
        ${isRegister ? `
          <label>Имя и фамилия
            <input name="full_name" autocomplete="name" required maxlength="100">
          </label>
        ` : ''}
        <label>Логин
          <input name="username" autocomplete="username" required minlength="3" maxlength="40">
        </label>
        <label>Пароль
          <input name="password" type="password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required ${isRegister ? 'minlength="8"' : ''}>
        </label>
        <button class="submit-button" type="submit">${isRegister ? 'Создать аккаунт' : 'Войти'}</button>
        <p class="auth-switch">${isRegister
          ? 'Уже есть аккаунт? <a href="/login">Войти</a>'
          : 'Нет аккаунта? <a href="/register">Создать аккаунт</a>'}</p>
        <p class="form-message" id="auth-message" role="status">${esc(message)}</p>
      </form>
    </section>`;

  $('#auth-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type="submit"]', form);
    const messageNode = $('#auth-message');
    button.disabled = true;
    messageNode.textContent = '';
    try {
      const payload = Object.fromEntries(new FormData(form));
      if (isRegister) {
        const result = await api('/api/register', jsonBody(payload));
        showAuth(false, result.message || 'Аккаунт создан. Теперь войдите.');
        history.replaceState(null, '', '/login?registered=1');
      } else {
        await api('/api/login', jsonBody(payload));
        await loadApp();
      }
    } catch (error) {
      messageNode.textContent = error.message;
      button.disabled = false;
    }
  });
}

function setWorkspace(user, sidebarContent, mainContent) {
  app.innerHTML = `
    <div class="workspace">
      <aside class="sidebar">
        <button class="new-chat" id="new-check" type="button">＋ Новый чат</button>
        <nav class="history-list" id="history-list">${sidebarContent}</nav>
        <div class="sidebar-user">
          <span>${esc(user.full_name)}</span>
          <button class="plain-button" id="logout" type="button">Выйти</button>
        </div>
      </aside>
      <section class="main-area">
        <header class="topline"><span>Home</span><span>${user.role === 'teacher' ? 'Преподаватель' : 'Студент'}</span></header>
        <main class="main-content" id="main-content">${mainContent}</main>
      </section>
    </div>`;

  $('#logout').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } finally { showAuth(false); }
  });
}

async function loadApp() {
  try {
    const data = await api('/api/me');
    if (data.user.role === 'teacher') await teacherHome(data.user);
    else await studentHome(data.user);
  } catch {
    showAuth(false);
  }
}

function historyRows(rows) {
  if (!rows.length) return '<p class="empty-history">Пока нет проверок</p>';
  return rows.map((row) => {
    const status = row.status === 'completed' ? 'Готово' : row.status === 'error' ? 'Ошибка' : 'В обработке';
    const date = row.created_at ? new Date(row.created_at).toLocaleDateString('ru-RU') : '';
    return `
      <button class="history-item" type="button" data-result="${Number(row.id)}">
        <span class="history-name">${esc(row.report_filename || `Проверка №${row.id}`)}</span>
        <span class="history-date">${esc(date)}${row.group_name ? ` · ${esc(row.group_name)}` : ''}</span>
        <span class="history-status">${status}</span>
      </button>`;
  }).join('');
}

function wireHistory() {
  document.querySelectorAll('[data-result]').forEach((button) => {
    button.addEventListener('click', async () => {
      const main = $('#main-content');
      main.innerHTML = '<p class="plain-status">Загружаю результат…</p>';
      try {
        const data = await api(`/api/results/${button.dataset.result}`);
        renderResult(data.result, data.id, main);
        document.querySelectorAll('.history-item').forEach((item) => item.classList.toggle('active', item === button));
      } catch (error) {
        main.innerHTML = `<p class="form-message">${esc(error.message)}</p>`;
      }
    });
  });
}

function wireFileInput(input, meta, clearButton, emptyText) {
  const update = () => {
    const files = Array.from(input.files || []);
    meta.textContent = files.length ? files.map((file) => file.name).join(', ') : emptyText;
    clearButton.hidden = files.length === 0;
  };
  input.addEventListener('change', update);
  clearButton.addEventListener('click', () => {
    input.value = '';
    update();
  });
  update();
}

function groupStatusLabel(status) {
  if (status === 'approved') return 'подтверждена';
  if (status === 'pending') return 'ожидает подтверждения';
  if (status === 'rejected') return 'заявка отклонена';
  return 'статус неизвестен';
}

function studentForm(user, groups, notice = '') {
  const approvedGroups = groups.filter((group) => group.status === 'approved');
  const hasAccess = Boolean(user.approved && approvedGroups.length);

  // Всегда показываем явный выбор адресата, даже если доступна только одна группа.
  // group_id отправляется в FormData и сохраняется backend вместе с проверкой.
  const groupControl = approvedGroups.length
    ? `<label class="group-field" for="submission-group">Кому отправить работу
        <select id="submission-group" name="group_id" required>
          ${approvedGroups.map((group) => `
            <option value="${Number(group.id)}">${esc(group.teacher_name || 'Преподаватель')} — ${esc(group.name)}</option>
          `).join('')}
        </select>
      </label>`
    : `<p class="form-message">Нет подтверждённых групп. Подключитесь к группе преподавателя и дождитесь подтверждения.</p>`;

  const groupList = groups.length
    ? `<div class="group-statuses">${groups.map((group) => `
        <div class="group-status">
          ${esc(group.teacher_name || 'Преподаватель')} — ${esc(group.name)}
          <span>${esc(groupStatusLabel(group.status))}</span>
        </div>`).join('')}
      </div>`
    : '<p class="group-empty">Вы пока не подключены ни к одной группе.</p>';

  return `
    <section class="submission-screen">
      <section class="group-access" aria-label="Группы преподавателей">
        <details class="group-management" ${notice ? 'open' : ''}>
          <summary>Мои группы и подключение к преподавателю</summary>
          ${groupList}
          <form id="join-form" class="join-form">
            <input name="code" placeholder="Код группы преподавателя" required aria-label="Код группы преподавателя">
            <button class="plain-button" type="submit">Подключиться</button>
          </form>
          <div id="join-message" class="form-message" role="status">${esc(notice)}</div>
        </details>
      </section>

      ${!user.approved ? '<p class="form-message access-pending">Отправка работы станет доступна после подтверждения преподавателем.</p>' : ''}

      <form id="analysis-form" class="submission-form">
        ${groupControl}
        <label class="file-prompt" for="report-file">
          <span class="plus">＋</span><span>Прикрепите отчёт сюда</span>
        </label>
        <input class="visually-hidden" id="report-file" name="report_file" type="file" accept=".docx,.pdf,.txt" required>
        <div class="file-meta" id="report-meta">Файл не выбран</div>

        <label class="file-prompt" for="guide-file">
          <span class="plus">＋</span><span>Прикрепите методичку сюда (необязательно)</span>
        </label>
        <input class="visually-hidden" id="guide-file" name="guide_file" type="file" accept=".docx,.pdf,.txt">
        <div class="file-meta" id="guide-meta">Файл не выбран</div>

        <textarea class="question-input" id="question" name="question" rows="2" placeholder="Напишите сюда вопрос (необязательно)"></textarea>

        <div class="form-bottom">
          <span class="form-message" id="analysis-status" role="status"></span>
          <button class="submit-button" type="submit" ${hasAccess ? '' : 'disabled'}>Отправить на проверку</button>
        </div>
      </form>
    </section>`;
}

async function studentHome(user, notice = '') {
  const [groupsData, historyData] = await Promise.all([api('/api/groups'), api('/api/submissions')]);
  const groups = groupsData.groups || [];
  setWorkspace(user, historyRows(historyData.submissions || []), studentForm(user, groups, notice));
  wireHistory();

  const newButton = $('#new-check');
  newButton.addEventListener('click', () => {
    document.querySelectorAll('.history-item').forEach((item) => item.classList.remove('active'));
    $('#main-content').innerHTML = studentForm(user, groups);
    wireSubmissionForm(user);
    wireJoinForm(user);
  });
  wireSubmissionForm(user);

  wireJoinForm(user);
}

function wireJoinForm(user) {
  const joinForm = $('#join-form');
  if (!joinForm) return;
  joinForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('button', joinForm);
    button.disabled = true;
    try {
      const result = await api('/api/groups/join', jsonBody({ code: new FormData(joinForm).get('code') }));
      await studentHome(user, result.message || 'Заявка отправлена преподавателю.');
    } catch (error) {
      $('#join-message').textContent = error.message;
      button.disabled = false;
    }
  });
}

function wireSubmissionForm(user) {
  const form = $('#analysis-form');
  if (!form) return;
  const report = $('#report-file');
  const guide = $('#guide-file');
  wireFileInput(report, $('#report-meta'), createClearButton(report, $('#report-meta'), 'Файл не выбран'), 'Файл не выбран');
  wireFileInput(guide, $('#guide-meta'), createClearButton(guide, $('#guide-meta'), 'Файл не выбран'), 'Файл не выбран');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('button[type="submit"]', form);
    const status = $('#analysis-status');
    button.disabled = true;
    status.textContent = 'Идёт проверка. Это может занять несколько минут…';
    try {
      const result = await api('/api/analyze', { method: 'POST', body: new FormData(form) });
      status.textContent = '';
      const main = $('#main-content');
      renderResult(result.result, result.id, main);
      const history = await api('/api/submissions');
      const list = $('#history-list');
      list.innerHTML = historyRows(history.submissions || []);
      wireHistory();
    } catch (error) {
      status.textContent = error.message;
      button.disabled = !user.approved;
    }
  });
}

function createClearButton(input, meta, emptyText) {
  const holder = document.createElement('div');
  holder.className = 'file-clear-line';
  meta.parentNode.insertBefore(holder, meta.nextSibling);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'plain-button clear-file';
  button.textContent = 'Убрать';
  button.hidden = true;
  holder.append(button);
  button.addEventListener('click', () => {
    input.value = '';
    meta.textContent = emptyText;
    button.hidden = true;
  });
  // wireFileInput expects a clear button; the label is not nested inside the input.
  return button;
}

function statusClass(status) {
  if (status === 'выполнено') return 'status-good';
  if (status === 'не выполнено' || status === 'ошибка') return 'status-bad';
  if (status === 'частично' || status === 'возможная ошибка' || status === 'замечание') return 'status-warn';
  return 'status-muted';
}

function renderResult(result, id, container) {
  const data = result || {};
  const overview = data.document_overview || {};
  const rating = data.rating || {};
  const tasks = Array.isArray(data.task_inventory) ? data.task_inventory : [];
  const criteria = Array.isArray(data.generated_criteria) ? data.generated_criteria : [];
  const findings = Array.isArray(data.findings) ? data.findings : [];
  const positives = Array.isArray(data.positive_observations) ? data.positive_observations : [];
  const limitations = Array.isArray(data.limitations) ? data.limitations : [];
  const score = rating.score === undefined || rating.score === null ? '—' : Number(rating.score);

  const criteriaHtml = criteria.length ? criteria.map((criterion, index) => {
    const max = Number(criterion.max_score || 0);
    const points = Number(criterion.score || 0);
    const ratio = max > 0 ? points / max : -1;
    const dot = !criterion.applicable ? 'dot-muted' : ratio >= 0.8 ? 'dot-good' : ratio >= 0.5 ? 'dot-warn' : 'dot-bad';
    return `<article class="result-row">
      <span class="result-dot ${dot}" aria-hidden="true"></span>
      <div class="result-row-body">
        <div class="result-row-title"><b>${esc(criterion.criterion || `Критерий ${index + 1}`)}</b>
          <span>${criterion.applicable ? `${points} / ${max}` : 'Не применяется'}</span></div>
        <p>${esc(criterion.reason || '')}</p>
      </div>
    </article>`;
  }).join('') : '<p class="empty-note">Критерии не сформированы.</p>';

  const tasksHtml = tasks.length ? tasks.map((task, index) => `
    <details class="detail-row">
      <summary><span>${esc(task.task || `Задание ${index + 1}`)}</span><span class="${statusClass(task.status)}">${esc(task.status || 'Статус не указан')}</span></summary>
      <p><b>Данные из работы:</b> ${esc(task.evidence || 'Не указаны')}</p>
      <p>${esc(task.explanation || '')}</p>
    </details>`).join('') : '<p class="empty-note">Задания не выделены.</p>';

  const findingsHtml = findings.length ? findings.map((finding) => `
    <article class="finding-row">
      <div class="finding-heading"><b>${esc(finding.location || 'Замечание')}</b><span class="${statusClass(finding.type)}">${esc(finding.type || 'Замечание')}</span></div>
      ${finding.evidence ? `<p><b>В работе:</b> ${esc(finding.evidence)}</p>` : ''}
      ${finding.explanation ? `<p>${esc(finding.explanation)}</p>` : ''}
      ${finding.recommendation ? `<p><b>Рекомендация:</b> ${esc(finding.recommendation)}</p>` : ''}
    </article>`).join('') : '<p class="empty-note">Явные замечания не сформированы.</p>';

  container.innerHTML = `
    <section class="result-screen">
      <div class="result-heading">
        <button class="back-button" id="back-to-new" type="button">${$('#new-check')?.textContent.includes('Группы') ? '← К группам' : '← Новый чат'}</button>
        <span>Проверка №${Number(id)}</span>
      </div>
      <h1>${esc(overview.subject || 'Результат проверки')}</h1>
      <p class="score-line">Оценка: <b>${esc(score)}${score === '—' ? '' : ' / 100'}</b>${rating.label ? ` · ${esc(rating.label)}` : ''}</p>
      ${rating.explanation ? `<p class="result-explanation">${esc(rating.explanation)}</p>` : ''}
      ${rating.limitations ? `<p class="result-caveat">Ограничения оценки: ${esc(rating.limitations)}</p>` : ''}

      <h2>Критерии проверки</h2>
      <div class="criteria-list">${criteriaHtml}</div>

      ${overview.goal || overview.method || overview.summary ? `
        <h2>О документе</h2>
        ${overview.goal ? `<p><b>Цель:</b> ${esc(overview.goal)}</p>` : ''}
        ${overview.method ? `<p><b>Метод:</b> ${esc(overview.method)}</p>` : ''}
        ${overview.summary ? `<p>${esc(overview.summary)}</p>` : ''}` : ''}

      <h2>Замечания</h2>
      <div>${findingsHtml}</div>

      ${tasks.length ? `<h2>Выполнение заданий</h2><div class="tasks-list">${tasksHtml}</div>` : ''}
      ${positives.length ? `<h2>Что выполнено хорошо</h2><ul class="simple-list">${positives.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}
      ${limitations.length ? `<h2>Что не удалось проверить</h2><ul class="simple-list">${limitations.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}
      ${data.overall_conclusion ? `<h2>Вывод</h2><p>${esc(data.overall_conclusion)}</p>` : ''}
      ${data.confidence ? `<p class="confidence">Уверенность анализа: ${esc(data.confidence)}</p>` : ''}
    </section>`;

  $('#back-to-new', container).addEventListener('click', () => $('#new-check')?.click());
}

async function teacherHome(user) {
  const [groupsData, studentsData, historyData] = await Promise.all([
    api('/api/groups'), api('/api/teacher/students'), api('/api/submissions')
  ]);
  const groups = groupsData.groups || [];
  const students = studentsData.students || [];
  const content = `
    <section class="teacher-screen">
      <h1>Группы</h1>
      <form id="create-group" class="create-group-form">
        <input name="name" required maxlength="100" placeholder="Название группы" aria-label="Название группы">
        <button class="plain-button" type="submit">Создать</button>
      </form>
      <div class="form-message" id="group-message" role="status"></div>
      <div class="teacher-groups">${groups.length ? groups.map((group) => `
        <div class="teacher-group"><b>${esc(group.name)}</b><span>Код: <code>${esc(group.join_code)}</code></span><span>${Number(group.student_count || 0)} студентов</span></div>
      `).join('') : '<p class="empty-note">Групп пока нет.</p>'}</div>

      <h2>Заявки и студенты</h2>
      <div class="student-list">${students.length ? students.map((student) => `
        <div class="student-line">
          <div><b>${esc(student.full_name)}</b><small>${esc(student.username)} · ${esc(student.group_name)}</small></div>
          ${student.membership_status === 'pending' ? `
            <div class="student-actions">
              <button type="button" class="plain-button" data-approve="${Number(student.id)}" data-value="true">Принять</button>
              <button type="button" class="plain-button" data-approve="${Number(student.id)}" data-value="false">Отклонить</button>
            </div>` : `<span>${student.membership_status === 'approved' ? 'Подтверждён' : 'Отклонён'}</span>`}
        </div>`).join('') : '<p class="empty-note">Заявок пока нет.</p>'}</div>
      <h2>Проверки студентов</h2>
      <div class="teacher-history">${historyRows(historyData.submissions || [])}</div>
    </section>`;
  setWorkspace(user, historyRows(historyData.submissions || []), content);
  wireHistory();
  $('#new-check').textContent = 'Группы';
  $('#new-check').addEventListener('click', () => loadApp());

  $('#create-group').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    try {
      const data = await api('/api/groups', jsonBody({ name: new FormData(form).get('name') }));
      $('#group-message').textContent = `Группа создана. Код: ${data.join_code}`;
      await teacherHome(user);
      $('#group-message').textContent = `Группа создана. Код: ${data.join_code}`;
    } catch (error) {
      $('#group-message').textContent = error.message;
      button.disabled = false;
    }
  });

  document.querySelectorAll('[data-approve]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/api/teacher/students/${button.dataset.approve}/approve`, jsonBody({ approve: button.dataset.value === 'true' }));
        await teacherHome(user);
      } catch (error) {
        alert(error.message);
        button.disabled = false;
      }
    });
  });
}

(async () => {
  const registered = new URLSearchParams(location.search).get('registered') === '1';
  try {
    await api('/api/me');
    await loadApp();
  } catch {
    showAuth(false, registered ? 'Аккаунт создан. Теперь войдите.' : '');
  }
})();
