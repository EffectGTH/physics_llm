from getpass import getpass
from backend.database import init_db, create_user
init_db()
print("Создание первого аккаунта преподавателя")
username=input("Логин: ").strip()
full_name=input("ФИО: ").strip()
password=getpass("Пароль (минимум 8 символов): ")
if len(password)<8: raise SystemExit("Пароль должен содержать минимум 8 символов.")
try:
    create_user(username,full_name,password,"teacher",True)
    print("Аккаунт преподавателя создан. Теперь запустите python main.py")
except Exception as exc:
    print(f"Не удалось создать аккаунт: {exc}")
