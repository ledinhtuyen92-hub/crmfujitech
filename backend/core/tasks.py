import os
import tarfile
import traceback
from datetime import datetime
from io import StringIO
import json
import codecs

from concurrent.futures import ThreadPoolExecutor, as_completed

from celery import shared_task
from django.core.management import call_command
from django.utils import timezone
from dashboard.models import SystemBackupConfig, BackupHistoryLog
from django.conf import settings


def _flush_log(log, logs):
    """Đồng bộ nội dung logs hiện tại xuống DB để giao diện theo dõi theo thời gian thực."""
    if log is None:
        return
    log.logs = "\n".join(logs)
    if log.pk:
        log.save(update_fields=["logs"])
    else:
        log.save()

@shared_task
def schedule_check_backup():
    """
    Chạy mỗi giờ bằng Celery Beat (cấu hình trong admin hoặc setting).
    Kiểm tra cấu hình SystemBackupConfig xem có đến giờ chạy chưa.
    """
    config = SystemBackupConfig.objects.first()
    if not config or not config.is_active:
        return "Backup is disabled."
    
    now = timezone.localtime(timezone.now())
    
    # Logic kiểm tra lịch trình cơ bản
    should_run = False
    if config.schedule_type == 'hourly':
        if now.minute == config.schedule_time.minute:
            should_run = True
    elif config.schedule_type == 'daily':
        if now.hour == config.schedule_time.hour and now.minute == config.schedule_time.minute:
            should_run = True
    elif config.schedule_type == 'weekly':
        if now.weekday() == (config.schedule_day_of_week or 6) and now.hour == config.schedule_time.hour and now.minute == config.schedule_time.minute:
            should_run = True

    if should_run:
        run_automated_backup.delay()
        return "Triggered automated backup."
    
    return "Not scheduled to run now."

def sync_media_to_r2(config, s3_client, logs, log=None):
    import mimetypes
    from django.conf import settings
    logs.append("4. Đang đồng bộ Media lên Cloudflare R2 (Incremental Sync)...")
    _flush_log(log, logs)
    media_dir = settings.MEDIA_ROOT
    if not os.path.exists(media_dir):
        logs.append("   [Bỏ qua] Thư mục media trống.")
        _flush_log(log, logs)
        return
        
    bucket = config.r2_bucket_name
    prefix = 'media_sync/'
    
    remote_files = {}
    try:
        paginator = s3_client.get_paginator('list_objects_v2')
        for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
            if 'Contents' in page:
                for obj in page['Contents']:
                    remote_files[obj['Key']] = obj['Size']
    except Exception as e:
        logs.append(f"   [Cảnh báo] Lỗi khi lấy danh sách file trên R2: {str(e)}")
        
    to_upload = []
    skipped_count = 0
    
    for root, dirs, files in os.walk(media_dir):
        for file in files:
            local_path = os.path.join(root, file)
            rel_path = os.path.relpath(local_path, media_dir)
            s3_key = prefix + rel_path.replace('\\', '/')
            local_size = os.path.getsize(local_path)
            
            if s3_key not in remote_files or remote_files[s3_key] != local_size:
                to_upload.append((local_path, rel_path, s3_key))
            else:
                skipped_count += 1

    uploaded_count = 0
    failed_count = 0
    total_upload = len(to_upload)
    if total_upload:
        logs.append(f"   Phát hiện {total_upload} file mới/cập nhật cần upload (bỏ qua {skipped_count} file cũ)...")
        _flush_log(log, logs)

        def _upload_one(item):
            l_path, r_path, key = item
            content_type = mimetypes.guess_type(l_path)[0] or 'application/octet-stream'
            s3_client.upload_file(
                l_path,
                bucket,
                key,
                ExtraArgs={'ContentType': content_type}
            )
            return r_path

        with ThreadPoolExecutor(max_workers=8) as executor:
            futures = {executor.submit(_upload_one, item): item for item in to_upload}
            for idx, future in enumerate(as_completed(futures), start=1):
                _, r_path, _ = futures[future]
                try:
                    future.result()
                    uploaded_count += 1
                except Exception as e:
                    failed_count += 1
                    if failed_count <= 5:
                        logs.append(f"   [Cảnh báo] Không thể upload {r_path}: {str(e)}")
                if idx % 100 == 0 and idx < total_upload:
                    logs.append(f"   Tiến độ upload Media: {idx}/{total_upload} file...")
                    _flush_log(log, logs)
                
    logs.append(f"   Thành công: Đã upload {uploaded_count} file mới. Đã bỏ qua {skipped_count} file cũ." + (f" (Lỗi: {failed_count})" if failed_count else ""))
    _flush_log(log, logs)

@shared_task
def run_automated_backup():
    config = SystemBackupConfig.objects.first()
    if not config:
        return "No configuration found."

    log = BackupHistoryLog.objects.create(status='running')
    logs = []
    
    try:
        # 1. Đóng gói dữ liệu ra file JSON
        logs.append("1. Đang trích xuất Database (dumpdata)...")
        out = StringIO()
        call_command(
            'dumpdata', 
            natural_foreign=True, 
            natural_primary=True,
            exclude=['contenttypes', 'auth.Permission', 'sessions.session', 'ai_agents.companyaikey', 'ai_agents.systemaikey'],
            stdout=out
        )
        json_data = out.getvalue()
        parsed_json = json.loads(json_data)
        
        import tempfile
        temp_dir = tempfile.gettempdir()
        
        sync_file = os.path.join(temp_dir, 'sync_data.json')
        with codecs.open(sync_file, 'w', encoding='utf-8') as f:
            json.dump(parsed_json, f, ensure_ascii=False, indent=2)
        logs.append(f"   Thành công: Trích xuất {len(parsed_json)} bản ghi.")

        # 2. Đóng gói Dữ liệu (chỉ có DB)
        logs.append("2. Đang nén file dữ liệu (DB)...")
        date_str = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_tar = os.path.join(temp_dir, f'crm_db_backup_{date_str}.tar.gz')
        
        with tarfile.open(backup_tar, "w:gz") as tar:
            if os.path.exists(sync_file):
                tar.add(sync_file, arcname=os.path.basename(sync_file))
        logs.append(f"   Thành công: Đã tạo file nén {os.path.basename(backup_tar)}")

        # 3. Upload lên Cloudflare R2 / S3
        if config.r2_access_key and config.r2_secret_key and config.r2_bucket_name:
            logs.append("3. Đang tải file lên Cloudflare R2...")
            _flush_log(log, logs)
            import boto3
            from botocore.client import Config
            session = boto3.session.Session()
            s3_client = session.client(
                service_name='s3',
                endpoint_url=config.r2_endpoint_url,
                aws_access_key_id=config.r2_access_key,
                aws_secret_access_key=config.r2_secret_key,
                config=Config(signature_version='s3v4', max_pool_connections=16),
                region_name='auto'
            )
            
            # Tải file lên
            s3_client.upload_file(backup_tar, config.r2_bucket_name, os.path.basename(backup_tar))
            logs.append(f"   Thành công: Tải lên hoàn tất.")
            
            # Cấu hình Retention Policy
            logs.append(f"   Đang kiểm tra và dọn dẹp các bản sao lưu cũ (giữ lại {config.keep_latest_count})...")
            response = s3_client.list_objects_v2(Bucket=config.r2_bucket_name, Prefix='crm_db_backup_')
            if 'Contents' in response:
                objects = sorted(response['Contents'], key=lambda x: x['LastModified'], reverse=True)
                objects_to_delete = objects[config.keep_latest_count:]
                if objects_to_delete:
                    delete_keys = [{'Key': obj['Key']} for obj in objects_to_delete]
                    s3_client.delete_objects(Bucket=config.r2_bucket_name, Delete={'Objects': delete_keys})
                    logs.append(f"   Đã xoá {len(delete_keys)} file DB cũ.")
            
            # 4. Sync Media incrementally
            sync_media_to_r2(config, s3_client, logs, log=log)
            
        else:
            logs.append("3. [Bỏ qua] Không có cấu hình R2/S3.")




        # Dọn dẹp file tạm
        if os.path.exists(backup_tar):
            os.remove(backup_tar)
            logs.append("5. Đã dọn dẹp file tạm.")

        log.status = 'success'
        log.end_time = timezone.now()
        log.logs = "\n".join(logs)
        log.save()
        return "Backup completed successfully."

    except Exception as e:
        log.status = 'error'
        log.end_time = timezone.now()
        error_trace = traceback.format_exc()
        logs.append(f"LỖI: {str(e)}\n{error_trace}")
        log.logs = "\n".join(logs)
        log.save()
        return f"Backup failed: {str(e)}"
    
    finally:
        # Tự động dọn dẹp lịch sử, chỉ giữ lại 200 bản ghi mới nhất
        excess_logs = BackupHistoryLog.objects.order_by('-start_time')[200:]
        if excess_logs.exists():
            excess_ids = list(excess_logs.values_list('id', flat=True))
            BackupHistoryLog.objects.filter(id__in=excess_ids).delete()

def garbage_collect_media(logs):
    from django.apps import apps
    from django.db.models import FileField, ImageField
    from django.conf import settings
    import os
    
    logs.append("3. Đang dọn dẹp file rác (Garbage Collection)...")
    
    media_dir = settings.MEDIA_ROOT
    if not os.path.exists(media_dir):
        logs.append("   [Bỏ qua] Thư mục media trống.")
        return
        
    referenced_files = set()
    
    for model in apps.get_models():
        file_fields = [f for f in model._meta.fields if isinstance(f, (FileField, ImageField))]
        if file_fields:
            try:
                for instance in model.objects.all():
                    for field in file_fields:
                        val = getattr(instance, field.name)
                        if val and hasattr(val, 'name') and val.name:
                            referenced_files.add(val.name)
            except Exception:
                pass
                
    try:
        from sales.models import Quotation, Order
        def extract_media_from_json(data):
            if isinstance(data, dict):
                for k, v in data.items():
                    if isinstance(v, str) and v.startswith('uploads/'):
                        referenced_files.add(v)
                    elif isinstance(v, str) and '/media/uploads/' in v:
                        try:
                            path = v.split('/media/')[1]
                            referenced_files.add(path)
                        except:
                            pass
                    extract_media_from_json(v)
            elif isinstance(data, list):
                for item in data:
                    extract_media_from_json(item)

        for q in Quotation.objects.all():
            if q.custom_data:
                extract_media_from_json(q.custom_data)
        for o in Order.objects.all():
            if o.custom_data:
                extract_media_from_json(o.custom_data)
    except Exception:
        pass
        
    deleted_count = 0
    for root, dirs, files in os.walk(media_dir):
        for file in files:
            local_path = os.path.join(root, file)
            rel_path = os.path.relpath(local_path, media_dir)
            rel_path_normalized = rel_path.replace('\\', '/')
            
            if rel_path_normalized not in referenced_files:
                try:
                    os.remove(local_path)
                    deleted_count += 1
                except:
                    pass
                    
    logs.append(f"   Thành công: Đã dọn dẹp {deleted_count} file mồ côi.")

def sync_media_from_r2(config, s3_client, logs, log=None):
    from django.conf import settings
    import os
    logs.append("4. Đang kéo file từ Cloudflare R2 về VPS (Media Pull)...")
    _flush_log(log, logs)
    
    media_dir = settings.MEDIA_ROOT
    os.makedirs(media_dir, exist_ok=True)
    
    bucket = config.r2_bucket_name
    prefix = 'media_sync/'
    
    to_download = []
    skipped_count = 0
    
    try:
        paginator = s3_client.get_paginator('list_objects_v2')
        for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
            if 'Contents' in page:
                for obj in page['Contents']:
                    s3_key = obj['Key']
                    if s3_key.endswith('/'):
                        continue
                    
                    rel_path = s3_key[len(prefix):]
                    local_path = os.path.join(media_dir, rel_path.replace('/', os.sep))
                    remote_size = obj['Size']
                    
                    if os.path.exists(local_path):
                        local_size = os.path.getsize(local_path)
                        if local_size == remote_size:
                            skipped_count += 1
                            continue
                            
                    to_download.append((s3_key, local_path))

        total_download = len(to_download)
        downloaded_count = 0
        failed_count = 0

        if total_download:
            logs.append(f"   Tìm thấy {total_download} file cần tải về (bỏ qua {skipped_count} file cũ)...")
            _flush_log(log, logs)

            # Tạo sẵn thư mục đích tránh race condition khi ghi đa luồng
            for _, l_path in to_download:
                os.makedirs(os.path.dirname(l_path), exist_ok=True)

            def _download_one(item):
                key, l_path = item
                s3_client.download_file(bucket, key, l_path)

            with ThreadPoolExecutor(max_workers=8) as executor:
                futures = {executor.submit(_download_one, item): item for item in to_download}
                for idx, future in enumerate(as_completed(futures), start=1):
                    key, _ = futures[future]
                    try:
                        future.result()
                        downloaded_count += 1
                    except Exception as e:
                        failed_count += 1
                        if failed_count <= 5:
                            logs.append(f"   [Cảnh báo] Lỗi tải {key}: {str(e)}")
                    if idx % 100 == 0 and idx < total_download:
                        logs.append(f"   Tiến độ tải Media: {idx}/{total_download} file...")
                        _flush_log(log, logs)

        logs.append(
            f"   Thành công: Đã kéo {downloaded_count} file mới. Đã bỏ qua {skipped_count} file cũ."
            + (f" (Lỗi: {failed_count})" if failed_count else "")
        )
        _flush_log(log, logs)
    except Exception as e:
        logs.append(f"   [Cảnh báo] Lỗi khi pull media từ R2: {str(e)}")
        _flush_log(log, logs)

def _prepare_restore_json(json_path, logs):
    """Lọc bỏ model hoặc field không tồn tại trên nhánh hiện tại để loaddata không lỗi."""
    from django.apps import apps

    with codecs.open(json_path, 'r', encoding='utf-8') as f:
        records = json.load(f)

    if not isinstance(records, list):
        return json_path

    valid_records = []
    skipped_models = {}
    skipped_fields = {}
    model_cache = {}
    for item in records:
        if not isinstance(item, dict):
            valid_records.append(item)
            continue
        model_label = item.get('model')
        if not model_label or '.' not in model_label:
            valid_records.append(item)
            continue
        if model_label not in model_cache:
            app_label, model_name = model_label.split('.', 1)
            try:
                model_cls = apps.get_model(app_label, model_name)
                model_cache[model_label] = {f.name for f in model_cls._meta.get_fields()}
            except LookupError:
                model_cache[model_label] = None

        allowed_fields = model_cache[model_label]
        if allowed_fields is None:
            skipped_models[model_label] = skipped_models.get(model_label, 0) + 1
            continue

        raw_fields = item.get('fields')
        if isinstance(raw_fields, dict):
            filtered_fields = {}
            for field_name, field_value in raw_fields.items():
                if field_name in allowed_fields:
                    filtered_fields[field_name] = field_value
                else:
                    skipped_fields.setdefault(model_label, set()).add(field_name)
            if len(filtered_fields) != len(raw_fields):
                item = {**item, 'fields': filtered_fields}

        valid_records.append(item)

    if not skipped_models and not skipped_fields:
        return json_path

    if skipped_models:
        skipped_summary = ", ".join(f"{k} ({v})" for k, v in sorted(skipped_models.items()))
        logs.append(f"   [Lưu ý] Bỏ qua dữ liệu của module không có trên phiên bản này: {skipped_summary}")
    if skipped_fields:
        fields_summary = ", ".join(
            f"{m}: {', '.join(sorted(fs))}" for m, fs in sorted(skipped_fields.items())
        )
        logs.append(f"   [Lưu ý] Bỏ qua trường dữ liệu của phiên bản khác: {fields_summary}")

    filtered_path = os.path.join(os.path.dirname(json_path), 'filtered_sync_data.json')
    with codecs.open(filtered_path, 'w', encoding='utf-8') as f:
        json.dump(valid_records, f, ensure_ascii=False)
    return filtered_path


def _relax_extra_not_null_columns(logs):
    """Nếu DB còn cột NOT NULL từ nhánh khác không thuộc model hiện tại, gỡ NOT NULL để loaddata không lỗi."""
    from django.apps import apps
    from django.db import connection

    if connection.vendor != 'postgresql':
        return

    model_columns_by_table = {
        model._meta.db_table: {f.column for f in model._meta.local_concrete_fields}
        for model in apps.get_models()
    }
    if not model_columns_by_table:
        return

    relaxed = []
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = ANY(%s)
              AND is_nullable = 'NO'
              AND column_default IS NULL
            ORDER BY table_name, ordinal_position
            """,
            [list(model_columns_by_table.keys())],
        )
        for table_name, column_name in cursor.fetchall():
            if column_name not in model_columns_by_table.get(table_name, set()):
                quoted_table = connection.ops.quote_name(table_name)
                quoted_col = connection.ops.quote_name(column_name)
                cursor.execute(f"ALTER TABLE {quoted_table} ALTER COLUMN {quoted_col} DROP NOT NULL;")
                relaxed.append(f"{table_name}.{column_name}")

    if relaxed:
        logs.append(f"   [Lưu ý] Gỡ ràng buộc NOT NULL cho cột thừa từ phiên bản khác: {', '.join(relaxed)}")


@shared_task
def run_restore_task(filename, sync_media=True):
    from dashboard.models import SystemBackupConfig, BackupHistoryLog
    import boto3
    from botocore.client import Config
    import os
    import tarfile
    from django.db import transaction
    from django.core.management import call_command
    import shutil
    
    config = SystemBackupConfig.objects.first()
    if not config:
        return "No config found."
    
    # Tạo log
    mode_label = "" if sync_media else " (Chỉ Database, bỏ qua Media)"
    log = BackupHistoryLog.objects.create(
        status='processing',
        action_type='restore',
        logs=f"Bắt đầu khôi phục từ file {filename}{mode_label}...",
    )
    logs = [log.logs]
    
    import tempfile
    import uuid
    # Tạo một thư mục tạm duy nhất cho mỗi tiến trình khôi phục
    temp_dir = os.path.join(tempfile.gettempdir(), f'tmp_restore_{uuid.uuid4().hex[:8]}')
    os.makedirs(temp_dir, exist_ok=True)
    tar_path = os.path.join(temp_dir, filename)
    
    try:
        logs.append("1. Đang tải file DB từ Cloudflare R2...")
        _flush_log(log, logs)
        s3_client = boto3.client(
            's3',
            endpoint_url=config.r2_endpoint_url,
            aws_access_key_id=config.r2_access_key,
            aws_secret_access_key=config.r2_secret_key,
            config=Config(signature_version='s3v4', max_pool_connections=16),
            region_name='auto'
        )
        s3_client.download_file(config.r2_bucket_name, filename, tar_path)
        
        logs.append("2. Đang giải nén và nạp Database...")
        _flush_log(log, logs)
        with tarfile.open(tar_path, "r:gz") as tar:
            tar.extractall(path=temp_dir)
            
        json_path = os.path.join(temp_dir, 'sync_data.json')
        
        if os.path.exists(json_path):
            restore_json_path = _prepare_restore_json(json_path, logs)
            _flush_log(log, logs)
            with transaction.atomic():
                # allow_cascade=True dùng TRUNCATE ... CASCADE để không lỗi FK khi DB có bảng từ nhánh khác (vd: live_sessions ở V2)
                call_command('flush', '--no-input', allow_cascade=True)
                _relax_extra_not_null_columns(logs)
                call_command('loaddata', restore_json_path, ignorenonexistent=True)
            # Tạo bản ghi BackupHistoryLog mới cho phiên restore này thay vì ghi đè bản ghi cũ vừa khôi phục
            log.pk = None
            logs.append("   Thành công: Đã khôi phục xong dữ liệu Database.")
            _flush_log(log, logs)

        if sync_media:
            garbage_collect_media(logs)
            _flush_log(log, logs)
            sync_media_from_r2(config, s3_client, logs, log=log)
        else:
            logs.append("3. [Bỏ qua] Chế độ chỉ khôi phục Database (giữ nguyên thư mục Media hiện tại).")
            logs.append("4. [Bỏ qua] Không kéo lại file Media từ Cloudflare R2.")
            _flush_log(log, logs)
            
        logs.append("Thành công: Đã phục hồi dữ liệu hoàn tất!")
        log.status = 'success'
        
    except Exception as e:
        import traceback
        logs.append(f"LỖI PHỤC HỒI: {str(e)}\n{traceback.format_exc()}")
        log.status = 'error'
    finally:
        # Dọn dẹp
        if os.path.exists(temp_dir):
            shutil.rmtree(temp_dir)
        log.end_time = timezone.now()
        log.logs = "\n".join(logs)
        log.save()
