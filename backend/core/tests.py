import io
import json
import tarfile
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

from django.core.management import call_command
from django.db import connection
from django.test import TransactionTestCase, override_settings

from core.tasks import run_restore_task
from dashboard.models import BackupHistoryLog, SystemBackupConfig
from users.models import Company


class RestoreBackupTaskTests(TransactionTestCase):
    def setUp(self):
        self._tmp_media = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_media.cleanup)
        self._media_override = override_settings(MEDIA_ROOT=self._tmp_media.name)
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.company = Company.objects.create(
            name="Restore Initial Co",
            workspace_id="RST01",
            tax_code="RST_TAX_01",
        )
        self.config = SystemBackupConfig.objects.create(
            r2_endpoint_url="https://example.r2.cloudflarestorage.com",
            r2_access_key="key",
            r2_secret_key="secret",
            r2_bucket_name="test-bucket",
        )

    def _build_backup_tar(self, tmp_dir, tar_name, records):
        json_path = Path(tmp_dir) / "sync_data.json"
        json_path.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
        tar_path = Path(tmp_dir) / tar_name
        with tarfile.open(tar_path, "w:gz") as tar:
            tar.add(json_path, arcname="sync_data.json")
        return tar_path

    def test_restore_succeeds_when_unregistered_fk_table_and_records_exist(self):
        # Giả lập bảng từ nhánh V2 (ví dụ live_sessions_liveplatformproduct) có FK trỏ tới users_company
        with connection.cursor() as cursor:
            cursor.execute(
                """
                CREATE TABLE IF NOT EXISTS test_unregistered_liveplatformproduct (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL REFERENCES users_company(id)
                );
                """
            )
            cursor.execute(
                "INSERT INTO test_unregistered_liveplatformproduct (company_id) VALUES (%s);",
                [self.company.id],
            )
            # Giả lập cột NOT NULL không default bị sót lại từ nhánh V2 (vd: ai_agents_aiagent.tts_speed)
            cursor.execute(
                """
                ALTER TABLE users_company
                ADD COLUMN IF NOT EXISTS test_v2_not_null_col VARCHAR(50) NOT NULL DEFAULT 'legacy';
                ALTER TABLE users_company
                ALTER COLUMN test_v2_not_null_col DROP DEFAULT;
                """
            )
        self.addCleanup(
            lambda: connection.cursor().execute(
                """
                DROP TABLE IF EXISTS test_unregistered_liveplatformproduct;
                ALTER TABLE users_company DROP COLUMN IF EXISTS test_v2_not_null_col;
                """
            )
        )

        # Tạo bản backup từ SystemBackupConfig + 1 company mới + 1 bản ghi model của nhánh khác
        out = io.StringIO()
        call_command(
            "dumpdata",
            "users.Company",
            "dashboard.SystemBackupConfig",
            natural_foreign=True,
            natural_primary=True,
            stdout=out,
        )
        records = json.loads(out.getvalue())
        for rec in records:
            if rec["model"] == "users.company":
                rec["fields"]["name"] = "Restored Company Name"
                rec["fields"]["future_v2_only_field"] = "v2_value"
        records.append(
            {
                "model": "live_sessions.liveplatformproduct",
                "pk": 999,
                "fields": {"name": "Live Product V2"},
            }
        )

        with tempfile.TemporaryDirectory() as tmp_dir:
            source_tar = self._build_backup_tar(tmp_dir, "crm_db_backup_test.tar.gz", records)

            fake_s3 = MagicMock()
            fake_s3.download_file.side_effect = lambda _b, _k, dst: Path(dst).write_bytes(
                source_tar.read_bytes()
            )
            fake_paginator = MagicMock()
            fake_paginator.paginate.return_value = []
            fake_s3.get_paginator.return_value = fake_paginator

            with patch("boto3.client", return_value=fake_s3):
                run_restore_task("crm_db_backup_test.tar.gz")

        log = BackupHistoryLog.objects.filter(action_type="restore").order_by("-id").first()
        self.assertIsNotNone(log)
        self.assertEqual(log.status, "success", log.logs)
        self.assertIn("live_sessions.liveplatformproduct (1)", log.logs)
        self.assertIn("users.company: future_v2_only_field", log.logs)
        self.assertIn("users_company.test_v2_not_null_col", log.logs)
        self.assertEqual(Company.objects.get(pk=self.company.id).name, "Restored Company Name")
        with connection.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM test_unregistered_liveplatformproduct;")
            self.assertEqual(cursor.fetchone()[0], 0)

    def test_restore_failure_rolls_back_flush_atomically(self):
        # Nếu loaddata lỗi giữa chừng, DB không bị xóa trắng
        bad_records = [
            {
                "model": "users.company",
                "pk": "invalid-pk-type",
                "fields": {"name": "Broken Company"},
            }
        ]
        with tempfile.TemporaryDirectory() as tmp_dir:
            source_tar = self._build_backup_tar(tmp_dir, "crm_db_backup_bad.tar.gz", bad_records)

            fake_s3 = MagicMock()
            fake_s3.download_file.side_effect = lambda _b, _k, dst: Path(dst).write_bytes(
                source_tar.read_bytes()
            )

            with patch("boto3.client", return_value=fake_s3):
                run_restore_task("crm_db_backup_bad.tar.gz")

        log = BackupHistoryLog.objects.filter(action_type="restore").order_by("-id").first()
        self.assertIsNotNone(log)
        self.assertEqual(log.status, "error")
        self.assertTrue(Company.objects.filter(pk=self.company.id).exists())

    def test_restore_db_only_skips_media_sync_and_gc(self):
        out = io.StringIO()
        call_command(
            "dumpdata",
            "users.Company",
            "dashboard.SystemBackupConfig",
            natural_foreign=True,
            natural_primary=True,
            stdout=out,
        )
        records = json.loads(out.getvalue())
        with tempfile.TemporaryDirectory() as tmp_dir, tempfile.TemporaryDirectory() as media_dir:
            existing_file = Path(media_dir) / "keep_me.txt"
            existing_file.write_text("keep", encoding="utf-8")

            source_tar = self._build_backup_tar(tmp_dir, "crm_db_backup_dbonly.tar.gz", records)
            fake_s3 = MagicMock()
            fake_s3.download_file.side_effect = lambda _b, _k, dst: Path(dst).write_bytes(
                source_tar.read_bytes()
            )

            with self.settings(MEDIA_ROOT=media_dir), patch("boto3.client", return_value=fake_s3):
                run_restore_task("crm_db_backup_dbonly.tar.gz", sync_media=False)

            # File media local vẫn được giữ nguyên và không gọi paginator tải từ R2
            self.assertTrue(existing_file.exists())
            fake_s3.get_paginator.assert_not_called()

        log = BackupHistoryLog.objects.filter(action_type="restore").order_by("-id").first()
        self.assertIsNotNone(log)
        self.assertEqual(log.status, "success", log.logs)
        self.assertIn("Chỉ Database, bỏ qua Media", log.logs)
        self.assertIn("Không kéo lại file Media", log.logs)

