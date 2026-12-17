"""Deterministic evidence checks that do not depend on the language model."""
from __future__ import annotations

import re
from typing import Any


def _norm(text: str) -> str:
    text = (text or "").lower().replace("²", "^2").replace("³", "^3")
    text = text.replace("ё", "е").replace("\\", " ")
    text = re.sub(r"\s+", " ", text)
    return text


# SI conversion factors for acceleration units, expressed in m/s².
_ACCEL = {
    ("м", "с"): 1.0,
    ("см", "с"): 0.01,
    ("м", "мин"): 1.0 / 3600.0,
    ("см", "мин"): 0.01 / 3600.0,
}


def find_acceleration_conversion_errors(text: str) -> list[dict[str, Any]]:
    """Find explicit acceleration conversions and compare their numeric result."""
    normalized = _norm(text)
    # Examples: 4 м/с^2 = 400 см/с^2; 360 м/мин^2 = 0,1 м/с^2.
    pattern = re.compile(
        r"(?P<a>\d+(?:[.,]\d+)?)\s*(?P<u1>см|м)\s*/\s*(?P<t1>с|сек|мин)\s*(?:\^\s*2|2)?\s*"
        r"=\s*(?P<b>\d+(?:[.,]\d+)?)\s*(?P<u2>см|м)\s*/\s*(?P<t2>с|сек|мин)\s*(?:\^\s*2|2)?"
    )
    errors = []
    for match in pattern.finditer(normalized):
        a = float(match.group("a").replace(",", "."))
        b = float(match.group("b").replace(",", "."))
        t1 = "с" if match.group("t1") in {"с", "сек"} else "мин"
        t2 = "с" if match.group("t2") in {"с", "сек"} else "мин"
        source_factor = _ACCEL[(match.group("u1"), t1)]
        target_factor = _ACCEL[(match.group("u2"), t2)]
        expected = a * source_factor / target_factor
        tolerance = max(1e-8, abs(expected) * 0.005)
        if abs(b - expected) > tolerance:
            errors.append({
                "expression": match.group(0),
                "expected": expected,
                "actual": b,
            })
    return errors


def _add_finding(result: dict[str, Any], finding: dict[str, str]) -> None:
    findings = result.setdefault("findings", [])
    signature = (finding["location"], finding["evidence"])
    if not any((x.get("location"), x.get("evidence")) == signature for x in findings if isinstance(x, dict)):
        findings.append(finding)
    result["findings"] = findings[:5]


def apply_evidence_audit(result: dict[str, Any], report_text: str) -> None:
    """Correct model claims when source text contains explicit contrary evidence."""
    text = _norm(report_text)
    tasks = result.get("task_inventory") or []

    # Empty coordinate lists are affirmative evidence that the coordinates were not entered.
    empty_points = re.search(
        r"(?:я\s+взял[ао]?\s+)?точк[иу]\s*:\s*(?:;\s*){1,}|координат[ы]\s*:\s*(?:;\s*){1,}",
        text,
    )
    image_section = text.split("описания изображений")[-1] if "описания изображений" in text else ""
    image_has_graph_evidence = bool(re.search(r"(?:точк[аи]|координат).{0,100}\d", image_section)) or bool(
        re.search(r"\(\s*\d+(?:[.,]\d+)?\s*[,;]\s*\d+(?:[.,]\d+)?\s*\)", image_section)
    )
    if empty_points and not image_has_graph_evidence:
        for task in tasks:
            if not isinstance(task, dict):
                continue
            task_text = _norm(str(task.get("task", "")) + " " + str(task.get("evidence", "")))
            if "график" in task_text and ("путь" in task_text or "пути" in task_text or "перемещ" in task_text or "s(t)" in task_text):
                task["status"] = "частично"
                task["evidence"] = "В отчёте указано описание графика, но после фразы «точки:» координаты не заполнены."
                task["explanation"] = "Форма графика описана, однако фактические координаты точек в текстовом слое отсутствуют. Само изображение графика может подтвердить построение только при его успешном распознавании."

        _add_finding(result, {
            "type": "невозможно проверить",
            "importance": "средняя",
            "location": "График зависимости пути от времени",
            "evidence": "В тексте присутствует пустой список после фразы «Я взяла точки:». Координаты не указаны.",
            "explanation": "По текстовому слою нельзя подтвердить выбранные точки. Нельзя приписывать студенту координаты, которые отсутствуют в отчёте.",
            "recommendation": "Добавить координаты точек в подпись к графику либо обеспечить читаемость самого графика.",
        })

    # Verify only conversions explicitly present in source text; never invent missing answers.
    conversion_errors = find_acceleration_conversion_errors(report_text)
    for item in conversion_errors:
        expression = item["expression"]
        expected = f'{item["expected"]:.8g}'.replace(".", ",")
        _add_finding(result, {
            "type": "ошибка",
            "importance": "высокая",
            "location": "Перевод единиц ускорения",
            "evidence": f"В отчёте записано: {expression}.",
            "explanation": f"Перевод не соответствует СИ. Расчётный результат: {expected} в указанных единицах справа.",
            "recommendation": "Исправить числовой результат перевода с использованием коэффициентов преобразования единиц.",
        })

    if conversion_errors:
        # If the model gave full credit for a criterion about unit conversion, reduce it
        # proportionally; do not let an independently detected error coexist with near-full credit.
        for criterion in result.get("generated_criteria") or []:
            if not isinstance(criterion, dict):
                continue
            label = _norm(str(criterion.get("criterion", "")) + " " + str(criterion.get("reason", "")))
            if any(word in label for word in ("перевод", "преобразован", "единиц измер")):
                maximum = max(0, int(criterion.get("max_score", 0) or 0))
                if maximum:
                    criterion["score"] = min(int(criterion.get("score", 0) or 0), round(maximum * 0.6))

    # Claims of specific graph coordinates must be backed by the report text itself.
    # We do not invalidate coordinates described by a separately analysed image here;
    # the caller may pass image descriptions in report_text when they are available.
    coordinate_claims = re.findall(r"\(\s*\d+(?:[.,]\d+)?\s*[,;]\s*\d+(?:[.,]\d+)?\s*\)", " ".join(
        str(x.get("evidence", "")) + " " + str(x.get("explanation", "")) for x in tasks if isinstance(x, dict)
    ))
    for claim in coordinate_claims:
        compact = re.sub(r"\s+", "", claim).replace(";", ",")
        source_compact = re.sub(r"\s+", "", text).replace(";", ",")
        if compact not in source_compact and not empty_points:
            _add_finding(result, {
                "type": "невозможно проверить",
                "importance": "средняя",
                "location": "Проверка координат графика",
                "evidence": f"В выводе анализа приведены координаты {claim}, но в текстовом слое отчёта они не найдены.",
                "explanation": "Координаты нельзя считать ответом студента без подтверждения в исходном документе.",
                "recommendation": "Не учитывать эти координаты при начислении баллов, пока они не подтверждены текстом или читаемым изображением.",
            })
            break
