const feedbackForm = document.getElementById('feedback-form');
const feedbackText = document.getElementById('feedback-text');
const feedbackStatus = document.getElementById('feedback-status');

feedbackForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = feedbackText.value.trim();
  if (!text) {
    feedbackStatus.textContent = 'Введите текст отзыва.';
    return;
  }
  const button = feedbackForm.querySelector('button[type="submit"]');
  button.disabled = true;
  feedbackStatus.textContent = 'Отправка...';
  try {
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Не удалось сохранить отзыв.');
    feedbackText.value = '';
    feedbackStatus.textContent = `Отзыв сохранён (№${data.id}). Спасибо!`;
  } catch (error) {
    feedbackStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
