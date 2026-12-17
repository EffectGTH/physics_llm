import unittest

from backend.evidence_audit import apply_evidence_audit, find_acceleration_conversion_errors


class EvidenceAuditTests(unittest.TestCase):
    def test_detects_wrong_acceleration_conversions(self):
        errors = find_acceleration_conversion_errors(
            "4 м/с² = 47700 см/с²; 25 см/с² = 0,2775 м/с²"
        )
        self.assertEqual(len(errors), 2)
        self.assertAlmostEqual(errors[0]["expected"], 400)
        self.assertAlmostEqual(errors[1]["expected"], 0.25)

    def test_accepts_correct_acceleration_conversions(self):
        self.assertEqual(
            find_acceleration_conversion_errors("4 м/с² = 400 см/с²; 25 см/с² = 0,25 м/с²"),
            [],
        )

    def test_marks_graph_with_empty_point_list_as_partial(self):
        result = {
            "task_inventory": [{
                "task": "Построение графика зависимости пути от времени",
                "status": "выполнено",
                "evidence": "Студент указал точки",
                "explanation": "График построен",
            }],
            "generated_criteria": [],
            "findings": [],
        }
        apply_evidence_audit(result, "Я построила график пути. Я взяла точки: ; ; ;")
        self.assertEqual(result["task_inventory"][0]["status"], "частично")
        self.assertTrue(any("координаты" in f["evidence"].lower() for f in result["findings"]))

    def test_does_not_flag_correct_conversion(self):
        result = {"task_inventory": [], "generated_criteria": [], "findings": []}
        apply_evidence_audit(result, "4 м/с² = 400 см/с²")
        self.assertEqual(result["findings"], [])


if __name__ == "__main__":
    unittest.main()
