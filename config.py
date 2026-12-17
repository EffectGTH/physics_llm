from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
UPLOADS_DIR = BASE_DIR / "uploads"
RESULTS_DIR = BASE_DIR / "results"
STATIC_DIR = BASE_DIR / "static"

DATABASE_PATH = DATA_DIR / "app.db"

# Модель можно заменить одной строкой, не меняя код приложения.
MODEL = os.getenv("OLLAMA_MODEL", "qwen3.5:2b")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
OLLAMA_TIMEOUT = int(os.getenv("OLLAMA_TIMEOUT", "900"))

# Умеренные значения по умолчанию для более широкого круга компьютеров.
# При нехватке памяти можно попробовать 4096; при достаточной памяти — 8192.
NUM_CTX = int(os.getenv("OLLAMA_NUM_CTX", "16000"))
NUM_PREDICT = int(os.getenv("OLLAMA_NUM_PREDICT", "8192"))
TEMPERATURE = float(os.getenv("OLLAMA_TEMPERATURE", "0.1"))

MAX_FILE_SIZE_MB = 25
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
MAX_TOTAL_TEXT_CHARS = 16000
ALLOWED_EXTENSIONS = {".docx", ".pdf", ".txt"}

for directory in (DATA_DIR, UPLOADS_DIR, RESULTS_DIR):
    directory.mkdir(parents=True, exist_ok=True)
