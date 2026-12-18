from types import SimpleNamespace
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from ai_agents.models import AiAgent, ApiUsageLog, CompanyAiKey
from ai_agents.services import fetch_gemini_text_models, generate_ai_reply, rank_gemini_models
from users.models import Company, Permission, Role, User


class GeminiAutoModelResolverTests(TestCase):
    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Fujitech AI Test", tax_code="0987654321")
        role = Role.objects.create(company=self.company, name="AI Admin Role")
        perm, _ = Permission.objects.get_or_create(
            code="ai_agent.manage_agents",
            defaults={"name": "Quản lý Trợ lý AI", "module": "ai_agent"},
        )
        role.permissions.add(perm)
        self.user = User.objects.create_user(
            username="ai_admin",
            email="ai_admin@test.com",
            password="Password123!",
            full_name="AI Admin",
            company=self.company,
            role=role,
            is_company_admin=True,
        )
        CompanyAiKey.objects.create(
            company=self.company,
            provider="gemini",
            api_key="AIza-test-key-123456",
            is_active=True,
            priority=100,
        )
        self.agent = AiAgent.objects.create(
            company=self.company,
            name="Thu Ha",
            provider="gemini",
            model_name="gemini-flash-latest",
            is_active=True,
        )

    def test_rank_gemini_models_prefers_newest_stable_matching_tier(self):
        raw_models = [
            "gemini-2.0-flash",
            "gemini-2.5-pro",
            "gemini-3.5-flash-preview-01",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-3.8-flash",
            "gemini-flash-latest",
        ]
        ranked_flash = rank_gemini_models(raw_models, "gemini-flash-latest")
        self.assertEqual(ranked_flash[0], "gemini-3.8-flash")
        self.assertEqual(ranked_flash[1], "gemini-2.5-flash")

        ranked_lite = rank_gemini_models(raw_models, "gemini-flash-lite-latest")
        self.assertEqual(ranked_lite[0], "gemini-2.5-flash-lite")

        ranked_pro = rank_gemini_models(raw_models, "gemini-pro-latest")
        self.assertEqual(ranked_pro[0], "gemini-2.5-pro")

    @patch("ai_agents.services.fetch_gemini_text_models", return_value=["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"])
    @patch("ai_agents.services.call_gemini")
    def test_generate_ai_reply_auto_resolves_when_latest_alias_404(self, mock_call_gemini, mock_fetch):
        calls = []

        def fake_call_gemini(api_key, agent, system_prompt, conversation_history):
            calls.append(agent.model_name)
            if agent.model_name == "gemini-flash-latest":
                raise RuntimeError("404 NOT_FOUND. models/gemini-flash-latest is not found for API version v1beta")
            return {"reply": "Dạ em chào anh chị ạ!", "sentiment": "neutral", "summary": "ok"}, {"input": 10, "output": 8}

        mock_call_gemini.side_effect = fake_call_gemini

        result = generate_ai_reply(self.agent, [{"role": "user", "content": "Tư vấn giúp mình"}], "Khách Test")
        self.assertFalse(result.get("error"))
        self.assertEqual(result.get("reply"), "Dạ em chào anh chị ạ!")
        self.assertEqual(calls, ["gemini-flash-latest", "gemini-2.5-flash"])
        self.assertEqual(mock_fetch.call_count, 1)

        # Agent instance model_name được giữ nguyên ở 'gemini-flash-latest', còn ApiUsageLog ghi đúng 'gemini-2.5-flash'
        self.assertEqual(self.agent.model_name, "gemini-flash-latest")
        usage_log = ApiUsageLog.objects.filter(agent=self.agent).latest("id")
        self.assertEqual(usage_log.model_name, "gemini-2.5-flash")

        # Lần gọi thứ 2 dùng ngay model tối ưu đã cache, không tốn roundtrip 404 nữa
        calls.clear()
        result2 = generate_ai_reply(self.agent, [{"role": "user", "content": "Giá bao nhiêu ạ?"}], "Khách Test")
        self.assertEqual(result2.get("reply"), "Dạ em chào anh chị ạ!")
        self.assertEqual(calls, ["gemini-2.5-flash"])

        # API danh sách agent trả về active_model thực tế đang dùng để hiển thị trên UI
        api_client = APIClient()
        api_client.force_authenticate(user=self.user)
        list_res = api_client.get("/api/ai_agents/agents/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        items = list_res.data if isinstance(list_res.data, list) else list_res.data.get("results", [])
        self.assertEqual(items[0]["model_name"], "gemini-flash-latest")
        self.assertEqual(items[0]["active_model"], "gemini-2.5-flash")

    @patch("ai_agents.services.fetch_gemini_text_models", return_value=["gemini-2.5-flash", "gemini-2.0-flash"])
    @patch("google.genai.Client")
    def test_verify_agent_model_allows_latest_alias_via_fallback(self, mock_client_cls, _mock_fetch):
        def fake_generate_content(model, contents):
            if model == "gemini-flash-latest":
                raise RuntimeError("404 NOT_FOUND. Model not found")
            if model == "gemini-nonexistent-xyz":
                raise RuntimeError("404 NOT_FOUND. Model not found")
            return SimpleNamespace(text="ok")

        mock_client = mock_client_cls.return_value
        mock_client.models.generate_content.side_effect = fake_generate_content

        api_client = APIClient()
        api_client.force_authenticate(user=self.user)

        res = api_client.patch(
            f"/api/ai_agents/agents/{self.agent.id}/",
            {"provider": "gemini", "model_name": "gemini-flash-latest", "name": "Thu Ha"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        # Model cụ thể không tồn tại vẫn phải bị chặn và trả về chi tiết lỗi từ provider
        bad_res = api_client.patch(
            f"/api/ai_agents/agents/{self.agent.id}/",
            {"provider": "gemini", "model_name": "gemini-nonexistent-xyz", "name": "Thu Ha"},
            format="json",
        )
        self.assertEqual(bad_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Chi tiết:", str(bad_res.data))

    @patch("google.genai.Client")
    def test_fetch_gemini_text_models_filters_experimental_and_open_weights(self, mock_client_cls):
        mock_client = mock_client_cls.return_value
        mock_client.models.list.return_value = [
            SimpleNamespace(name="models/gemini-2.5-flash", supported_actions=["generateContent"]),
            SimpleNamespace(name="models/gemma-3-27b-it", supported_actions=["generateContent"]),
            SimpleNamespace(name="models/learnlm-2.0-flash-experimental", supported_actions=["generateContent"]),
            SimpleNamespace(name="models/gemini-2.0-flash-exp", supported_actions=["generateContent"]),
            SimpleNamespace(name="models/gemini-embedding-001", supported_actions=["embedContent"]),
        ]
        models = fetch_gemini_text_models("AIza-test")
        self.assertEqual(models, ["gemini-2.5-flash"])

