from pathlib import Path
from io import BytesIO
import base64
import zipfile


def _paragraph_text(paragraph) -> str:
    text = paragraph.text.strip()
    try:
        nodes = paragraph._p.xpath('.//m:t')
        formula_text = ' '.join(node.text for node in nodes if node.text)
    except Exception:
        formula_text = ''
    if formula_text and formula_text not in text:
        return f'{text}\n[ТЕКСТ ИЗ ФОРМУЛЫ WORD: {formula_text}]'.strip()
    return text


def extract_docx(path: Path) -> str:
    from docx import Document
    from docx.oxml.text.paragraph import CT_P
    from docx.oxml.table import CT_Tbl
    from docx.text.paragraph import Paragraph
    from docx.table import Table
    doc = Document(path)
    parts = []
    table_number = 0
    for block in doc.element.body.iterchildren():
        if isinstance(block, CT_P):
            value = _paragraph_text(Paragraph(block, doc))
            if value: parts.append(value)
        elif isinstance(block, CT_Tbl):
            table_number += 1
            parts.append(f'\n[ТАБЛИЦА {table_number}]')
            for row in Table(block, doc).rows:
                parts.append(' | '.join(' / '.join(v for v in (_paragraph_text(p) for p in cell.paragraphs) if v) for cell in row.cells))
    for section in doc.sections:
        for paragraph in section.header.paragraphs + section.footer.paragraphs:
            value = _paragraph_text(paragraph)
            if value: parts.append('[КОЛОНТИТУЛ] ' + value)
    return '\n'.join(parts).strip()


def extract_pdf(path: Path) -> str:
    import fitz
    chunks = []
    with fitz.open(path) as document:
        for n, page in enumerate(document, start=1):
            chunks.append(f'[СТРАНИЦА {n}]\n{page.get_text("text").strip()}')
    return '\n\n'.join(chunks).strip()


def extract_file(path: Path) -> str:
    if not path.is_file(): raise FileNotFoundError(f'Файл не найден: {path.name}')
    ext = path.suffix.lower()
    if ext == '.docx': return extract_docx(path)
    if ext == '.pdf': return extract_pdf(path)
    if ext == '.txt': return path.read_text(encoding='utf-8-sig')
    raise ValueError('Поддерживаются только DOCX, PDF и TXT.')


def _to_jpeg_b64(data: bytes, max_side: int = 1600) -> str | None:
    try:
        from PIL import Image
        im = Image.open(BytesIO(data)).convert('RGB')
        im.thumbnail((max_side, max_side))
        buf = BytesIO(); im.save(buf, format='JPEG', quality=88, optimize=True)
        return base64.b64encode(buf.getvalue()).decode('ascii')
    except Exception:
        return None


def extract_images(path: Path, max_images: int = 8) -> list[str]:
    """Возвращает изображения отчёта в base64 для мультимодального запроса Ollama."""
    ext = path.suffix.lower(); images: list[str] = []
    if ext == '.docx':
        with zipfile.ZipFile(path) as zf:
            for name in sorted(n for n in zf.namelist() if n.startswith('word/media/')):
                encoded = _to_jpeg_b64(zf.read(name))
                if encoded: images.append(encoded)
                if len(images) >= max_images: break
    elif ext == '.pdf':
        import fitz
        with fitz.open(path) as doc:
            # Рендерим страницы, содержащие изображения/графики, а при их отсутствии — первые страницы.
            candidates = []
            for i, page in enumerate(doc):
                if page.get_images(full=True) or page.get_drawings(): candidates.append(i)
            if not candidates: candidates = list(range(min(len(doc), max_images)))
            for i in candidates[:max_images]:
                pix = doc[i].get_pixmap(matrix=fitz.Matrix(1.35, 1.35), alpha=False)
                encoded = _to_jpeg_b64(pix.tobytes('png'))
                if encoded: images.append(encoded)
    return images[:max_images]
