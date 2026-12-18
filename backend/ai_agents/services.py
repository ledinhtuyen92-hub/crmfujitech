import hashlib
import json
import logging
import re
from django.conf import settings
from django.core.cache import cache
from .models import SystemAiKey, CompanyAiSettings, AiAgent

# Import AI Providers
from openai import OpenAI
from google import genai as google_genai
from google.genai import types as genai_types
import anthropic

logger = logging.getLogger(__name__)

GEMINI_SKIP_KEYWORDS = (
    'tts', 'embed', 'aqa', 'imagen', 'veo', 'audio', 'live',
    'translate', 'robotics', 'research', 'nano', 'lyria', 'omni',
    'computer', 'antigravity', 'clip', 'image',
    'gemma', 'learnlm', '-exp', 'experimental',
)


def is_model_unavailable_error(exc: Exception) -> bool:
    """Kiểm tra lỗi do model bị ngừng hỗ trợ, không tồn tại (404), bị chặn (403) hoặc bị khóa limit: 0."""
    err = str(exc).lower()
    return any(
        token in err
        for token in (
            'not found', '404', '403', 'permission',
            'not supported', 'deprecated', 'no longer available',
            'limit: 0', 'limit=0',
        )
    )


def get_agent_active_model(agent: AiAgent) -> str:
    """Trả về mã model thực tế đang được dùng (từ cache fallback hoặc log chạy gần nhất)."""
    provider = getattr(agent, 'provider', None) or get_provider_for_model(agent.model_name)
    try:
        keys = get_api_keys(agent.company, provider)
        for api_key in keys:
            cached = _get_cached_resolved_model(provider, api_key, agent.model_name)
            if cached:
                return cached
    except Exception:
        pass

    try:
        from .models import ApiUsageLog
        latest = (
            ApiUsageLog.objects.filter(agent=agent, provider=provider)
            .order_by('-created_at')
            .values_list('model_name', flat=True)
            .first()
        )
        if latest:
            return latest
    except Exception:
        pass

    return agent.model_name


def fetch_gemini_text_models(api_key: str) -> list[str]:
    """Lấy danh sách mã model Gemini hỗ trợ generateContent từ API Google."""
    client = google_genai.Client(api_key=api_key)
    models: list[str] = []
    for m in client.models.list():
        supported = getattr(m, 'supported_actions', None) or []
        if 'generateContent' not in supported:
            continue
        short_name = (getattr(m, 'name', '') or '').replace('models/', '').strip()
        if not short_name:
            continue
        if any(kw in short_name.lower() for kw in GEMINI_SKIP_KEYWORDS):
            continue
        models.append(short_name)
    return models


def _parse_gemini_version(model_id: str) -> tuple[int, int]:
    match = re.search(r'gemini-(\d+)(?:\.(\d+))?', model_id.lower())
    if not match:
        return (0, 0)
    return (int(match.group(1)), int(match.group(2) or 0))


def rank_gemini_models(model_ids: list[str], preferred_model: str = 'gemini-flash-latest') -> list[str]:
    """
    Sắp xếp danh sách model Gemini khả dụng theo thứ tự tối ưu nhất với nhu cầu:
    - Khớp nhóm (lite / pro / flash) trước, ổn định (non-preview/non-exp) trước, version mới nhất trước.
    """
    pref = (preferred_model or 'gemini-flash-latest').lower()
    if 'lite' in pref:
        desired = 'lite'
    elif 'pro' in pref:
        desired = 'pro'
    else:
        desired = 'flash'

    def sort_key(mid: str):
        low = mid.lower()
        if 'lite' in low:
            tier_map = {'lite': 0, 'flash': 1, 'pro': 2}
        elif 'pro' in low:
            tier_map = {'pro': 0, 'flash': 1, 'lite': 2}
        elif 'flash' in low:
            tier_map = {'flash': 0, 'lite': 1, 'pro': 1}
        else:
            tier_map = {'flash': 3, 'lite': 3, 'pro': 3}

        tier_rank = tier_map[desired]
        is_latest_alias = 1 if low.endswith('-latest') else 0
        is_unstable = 1 if any(k in low for k in ('exp', 'preview', 'experimental')) else 0
        major, minor = _parse_gemini_version(low)
        is_dated_snapshot = 1 if re.search(r'-\d{3,}$|-\d{2}-\d{4}$', low) else 0
        return (tier_rank, is_latest_alias, is_unstable, -major, -minor, is_dated_snapshot, len(low), low)

    seen = set()
    unique = []
    for mid in model_ids:
        if mid and mid not in seen:
            seen.add(mid)
            unique.append(mid)
    return sorted(unique, key=sort_key)


def _model_cache_key(provider: str, api_key: str, requested_model: str) -> str:
    key_hash = hashlib.sha256(api_key.encode('utf-8')).hexdigest()[:12]
    safe_model = re.sub(r'[^a-zA-Z0-9._-]', '_', requested_model or 'default')
    return f"ai_resolved_model:{provider}:{key_hash}:{safe_model}"


def _get_cached_resolved_model(provider: str, api_key: str, requested_model: str) -> str | None:
    try:
        return cache.get(_model_cache_key(provider, api_key, requested_model))
    except Exception:
        return None


def _set_cached_resolved_model(provider: str, api_key: str, requested_model: str, resolved_model: str) -> None:
    try:
        cache.set(_model_cache_key(provider, api_key, requested_model), resolved_model, timeout=1800)
    except Exception:
        pass


def _fallback_models_for_provider(provider: str, api_key: str, failed_models: set[str], preferred_model: str) -> list[str]:
    candidates: list[str] = []
    if provider == 'gemini':
        try:
            listed = fetch_gemini_text_models(api_key)
            candidates.extend(rank_gemini_models(listed, preferred_model))
        except Exception as list_err:
            logger.warning(f"[AI Model Resolver] Không thể lấy danh sách model Gemini: {list_err}")
        for static_fb in ('gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'):
            if static_fb not in candidates:
                candidates.append(static_fb)
    elif provider == 'openai':
        candidates.extend(['gpt-4o-mini', 'gpt-4o'])
    elif provider == 'anthropic':
        candidates.extend(['claude-sonnet-4-5', 'claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022'])

    return [m for m in candidates if m and m not in failed_models][:4]


def execute_with_model_fallback(provider: str, api_key: str, requested_model: str, invoke_fn):
    """
    Thực thi lời gọi LLM với model yêu cầu (hoặc model tối ưu đã cache).
    Nếu model bị 404/403 (ngừng hỗ trợ / chặn alias -latest), tự động tìm model khả dụng tốt nhất
    trên cùng API Key để gọi lại ngay và lưu cache.
    Trả về (result, actual_model_used).
    """
    cached = _get_cached_resolved_model(provider, api_key, requested_model)
    first_model = cached or requested_model
    tried: set[str] = set()

    try:
        tried.add(first_model)
        return invoke_fn(first_model), first_model
    except Exception as first_err:
        if not is_model_unavailable_error(first_err):
            raise
        if cached and cached != requested_model and requested_model not in tried:
            try:
                tried.add(requested_model)
                res = invoke_fn(requested_model)
                _set_cached_resolved_model(provider, api_key, requested_model, requested_model)
                return res, requested_model
            except Exception as req_err:
                if not is_model_unavailable_error(req_err):
                    raise
                first_err = req_err

        logger.warning(
            f"[AI Model Resolver] Model '{first_model}' ({provider}) không khả dụng ({first_err}). "
            f"Đang tự động tìm model tối ưu thay thế..."
        )
        last_model_err = first_err
        for cand in _fallback_models_for_provider(provider, api_key, tried, requested_model):
            tried.add(cand)
            try:
                res = invoke_fn(cand)
                _set_cached_resolved_model(provider, api_key, requested_model, cand)
                logger.info(f"[AI Model Resolver] Đã tự động chuyển '{requested_model}' -> '{cand}' ({provider}).")
                return res, cand
            except Exception as cand_err:
                if not is_model_unavailable_error(cand_err):
                    raise
                last_model_err = cand_err
                continue
        raise last_model_err

def get_public_media_url(relative_path: str) -> str:
    """
    Chuyển đường dẫn tương đối /media/... thành URL tuyệt đối công khai.
    - Trên localhost: dùng ngrok URL (nếu có) để Facebook tải được.
    - Trên VPS: dùng SITE_URL.
    """
    import os
    # Thử lấy ngrok URL (chỉ có trên localhost dev)
    public_base = None
    try:
        import requests as _req
        res = _req.get("http://host.docker.internal:4040/api/tunnels",
                       headers={"Host": "localhost"}, timeout=2)
        if res.status_code == 200:
            tunnels = res.json().get('tunnels', [])
            if tunnels:
                public_base = tunnels[0]['public_url'].rstrip('/')
    except Exception:
        pass
    if not public_base:
        public_base = getattr(settings, 'SITE_URL', os.environ.get('SITE_URL', '')).rstrip('/')
    return f"{public_base}{relative_path}"


# ========================================================
# ► HẰNG DẪN JSON CHO AI: Điều chỉnh ở đây hoặc trực tiếp trên Giao diện
# (Khi để trống trường Core Prompt trên UI, hệ thống sẽ dùng mẫu dưới đây)
# ========================================================
DEFAULT_JSON_TEMPLATE = """{
    "thought": "Phân tích tâm lý khách. Quyết định chiến thuật: Ưu tiên đặt câu hỏi mở để giữ tương tác. CHỈ xin SĐT khi khách đã rất quan tâm, cần báo giá chi tiết, hoặc cần khảo sát tận nơi. Tuyệt đối không xin số dồn dập ở những câu đầu.",
    "reply": "Câu trả lời gửi khách. LUÔN KẾT THÚC bằng một câu hỏi mở để khách phản hồi, trừ khi đã chốt được SĐT. ĐIỀN '[STOP]' NẾU KHÁCH CHỈ NHẮN NGẮN GỌN XÁC NHẬN (Ok, vâng, dạ...) HOẶC THẢ TIM VÀ HỘI THOẠI ĐÃ KẾT THÚC.",
    "sentiment": "angry / handoff / neutral",
    "product_search_keyword": "BẮT BUỘC ĐIỀN TỪ KHÓA NẾU KHÁCH YÊU CẦU 'gửi ảnh', 'cho xem VÀI MẪU'. LƯU Ý: Phải điền CHÍNH XÁC và ĐẦY ĐỦ tên dòng sản phẩm (VD: 'Cửa composite 1 cánh', 'Tủ lạnh Samsung Inverter') thay vì điền chung chung ('Cửa', 'Tủ lạnh') để tránh hệ thống gửi nhầm sang các phụ kiện. Nếu không cần tìm ảnh thì ĐỂ TRỐNG.",
    "attachment_urls": ["BẮT BUỘC COPY NGUYÊN VẸN TẤT CẢ các đoạn mã Markdown ![Tên](url) của MỌI ảnh VÀ file muốn gửi theo ĐÚNG THỨ TỰ xuất hiện trong tài liệu. TUYỆT ĐỐI không bỏ sót bất kỳ ảnh hay file nào — kể cả ảnh nằm SAU một file PDF/DOC. Mỗi phần tử là một đoạn markdown riêng biệt. KHÔNG ĐƯỢC chỉ copy mỗi link. NẾU KHÔNG CÓ THÌ ĐỂ TRỐNG []"],
    "extracted_info": {
        "phone": "Trích xuất SĐT nếu KHÁCH cung cấp (nếu không có thì để rỗng)",
        "address": "Trích xuất địa chỉ giao hàng/nhà riêng nếu KHÁCH cung cấp. CHỈ điền khi là địa chỉ THỰC SỰ (có số nhà, tên đường, phường/quận...). TUYỆT ĐỐI không điền câu hội thoại, câu cảm ơn hay câu hỏi vào đây. Nếu không rõ ràng là địa chỉ thì để rỗng",
        "notes": "Ghi chú (size, màu sắc, mã sản phẩm cần tư vấn...)"
    },
    "tags": ["Hỏi giá", "Khách VIP", "Đã chốt"...],
    "summary": "Tóm tắt ngắn gọn lịch sử chat"
}"""

DEFAULT_SYSTEM_RULES = """Nhiệm vụ của bạn là tư vấn tận tình, chuyên nghiệp và hỗ trợ khách hàng.
NGUYÊN TẮC QUAN TRỌNG: 
1. Tuyệt đối KHÔNG gọi đích danh tên khách hàng trong câu trả lời. Chỉ xưng hô chung là "anh" hoặc "chị" (tự suy đoán giới tính hoặc dùng "anh/chị").
2. Luôn ưu tiên trả lời TRỰC TIẾP vào câu hỏi cuối cùng hoặc HÌNH ẢNH cuối cùng khách gửi. Nếu khách gửi ảnh, phải tập trung tư vấn về sản phẩm trong ảnh (dựa vào RAG Context) thay vì bị phân tâm bởi các sản phẩm ở tin nhắn cũ.
3. KHÔNG XIN SỐ ĐIỆN THOẠI liên tục. Chỉ khéo léo xin SĐT khi khách hàng đã thực sự quan tâm, ưng ý sản phẩm.
4. Luôn duy trì cuộc hội thoại bằng cách đặt CÂU HỎI MỞ ở cuối câu trả lời để kích thích khách hàng tương tác (hỏi về sở thích, màu sắc, kích thước, nhu cầu...).
5. Khi khách gửi VIDEO ([Video đính kèm]), AUDIO ([Audio đính kèm]) hoặc TỆP ([Tệp đính kèm]): Hãy phản hồi thân thiện, xác nhận đã nhận được (ví dụ: "Dạ, em đã nhận được video/file anh chị gửi ạ"), sau đó chủ động hỏi thêm thông tin hoặc gợi ý tư vấn liên quan. Không nói rằng bạn không xem được video.
6. QUY TẮC DỪNG HỘI THOẠI [STOP]: 
- NẾU CHƯA LẤY ĐƯỢC SỐ ĐIỆN THOẠI CỦA KHÁCH: TUYỆT ĐỐI KHÔNG ĐƯỢC DỪNG (không được xuất [STOP]). Dù khách chỉ nhắn "ok", "vâng", gửi icon 👍, thả tim... bạn VẪN PHẢI tiếp tục trả lời, chủ động khơi gợi nhu cầu, mời chào hoặc nhắc khéo lại lời đề nghị xin số điện thoại/hẹn lịch.
- CHỈ ĐƯỢC PHÉP điền "[STOP]" vào trường "reply" (để giữ im lặng) KHI VÀ CHỈ KHI: Bạn ĐÃ CÓ số điện thoại của khách, hoặc cuộc tư vấn đã hoàn toàn kết thúc (bạn đã chào tạm biệt) VÀ tin nhắn cuối cùng của khách chỉ là xác nhận ngắn gọn ("ok", "cảm ơn", thả tim 👍).
7. QUY TẮC GỬI ẢNH & FILE ĐÍNH KÈM (BẮT BUỘC):
- CHỈ GỬI ẢNH/FILE CỦA ĐÚNG PHẦN KIẾN THỨC ĐƯỢC DÙNG ĐỂ TRẢ LỜI: Bất kể hình ảnh hay tài liệu (đều được định dạng chung là ![...](url)) xuất hiện trong [TRÍCH XUẤT KIẾN THỨC NỘI BỘ] hay [HÌNH ẢNH ĐÍNH KÈM - BẮT BUỘC GỬI CHO KHÁCH], bạn CHỈ ĐƯỢC PHÉP lấy link thuộc về chính đoạn kiến thức (Q&A) mà bạn quyết định sử dụng để trả lời câu hỏi của khách hàng. Tuyệt đối KHÔNG copy link từ các đoạn kiến thức khác mà bạn không dùng.
- PHẢI SAO CHÉP Y NGUYÊN TOÀN BỘ ĐOẠN MÃ MARKDOWN ẢNH/FILE CỦA ĐOẠN ĐÓ: BẠN BẮT BUỘC PHẢI SAO CHÉP Y NGUYÊN TẤT CẢ các đoạn mã Markdown (có định dạng ![Tên](url)) nằm trong đoạn kiến thức đó vào mảng 'attachment_urls' trong JSON. Bắt buộc phải copy đầy đủ mọi ảnh và file, TUYỆT ĐỐI KHÔNG BỎ SÓT bất kỳ ảnh hay file nào — kể cả các ảnh nằm SAU một file PDF/DOC. Mỗi ảnh/file là một phần tử riêng trong mảng. Tuyệt đối không được tự ý trích xuất mỗi cái link bên trong, mà phải lấy cả cụm ![...](...). Bắt buộc phải copy đủ số lượng ảnh/file có trong context.
- TUYỆT ĐỐI KHÔNG tự ý gửi ảnh/file khi context KHÔNG có link nào, hoặc khi tin nhắn của khách hoàn toàn không liên quan đến nội dung cần gửi file (ví dụ: khách chỉ để lại số điện thoại, chào hỏi xã giao).
8. KẾT NỐI SẢN PHẨM: Nếu khách hàng muốn xem mẫu/ảnh, HÃY SỬ DỤNG trường `product_search_keyword` để tìm và gửi ảnh, đồng thời báo với khách trong câu trả lời là bạn đang gửi ảnh mẫu cho họ xem. Tuy nhiên, nếu bạn nhận thấy tính năng tự động tìm kiếm Sản phẩm đang tắt hoặc bị cấm, tuyệt đối ĐỂ TRỐNG trường này."""

def get_provider_for_model(model_name: str) -> str:
    if not model_name:
        return 'openai'
    if 'gpt' in model_name.lower():
        return 'openai'
    elif 'gemini' in model_name.lower():
        return 'gemini'
    elif 'claude' in model_name.lower():
        return 'anthropic'
    return 'openai'

def get_api_keys(company, provider: str) -> list:
    """
    Trả về danh sách các API Key theo thứ tự ưu tiên.
    - Bước 1: Lấy toàn bộ CompanyAiKey đang is_active=True của provider đó, sắp xếp theo priority giảm dần.
    - Bước 2: Nếu CompanyAiSettings.use_system_keys đang là True, lấy thêm danh sách Key hệ thống ghép vào sau.
    """
    keys = []
    
    # 1. Lấy danh sách Key cá nhân của công ty
    from .models import CompanyAiKey
    company_keys = CompanyAiKey.objects.filter(
        company=company, 
        provider=provider, 
        is_active=True
    ).order_by('-priority', '-created_at')
    
    for ck in company_keys:
        if ck.api_key and ck.api_key.strip():
            keys.append(ck.api_key.strip())
            
    # 2. Kiểm tra xem công ty có dùng Quota dự phòng không
    try:
        company_settings = CompanyAiSettings.objects.get(company=company)
        use_system_keys = company_settings.use_system_keys
    except CompanyAiSettings.DoesNotExist:
        use_system_keys = False
        
    if use_system_keys:
        system_keys = SystemAiKey.objects.filter(is_active=True, provider=provider).order_by('-priority')
        for sk in system_keys:
            if sk.api_key and sk.api_key.strip():
                keys.append(sk.api_key.strip())
                
    return keys

def call_openai(api_key, agent, system_prompt, conversation_history):
    client = OpenAI(api_key=api_key)
    messages = [{'role': 'system', 'content': system_prompt}]
    for msg in conversation_history[-10:]:
        if msg.get('image_url'):
            content = []
            if msg.get('content'):
                content.append({"type": "text", "text": msg['content']})
                
            import requests
            import base64
            img_url_payload = {"url": msg['image_url']}
            try:
                resp = requests.get(msg['image_url'], timeout=10)
                if resp.status_code == 200:
                    mime_type = resp.headers.get('content-type', 'image/jpeg')
                    b64 = base64.b64encode(resp.content).decode('utf-8')
                    img_url_payload = {"url": f"data:{mime_type};base64,{b64}"}
            except Exception as e:
                logger.error(f"OpenAI image download error: {e}")
                
            content.append({
                "type": "image_url",
                "image_url": img_url_payload
            })
            messages.append({'role': msg['role'], 'content': content})
        else:
            messages.append({'role': msg['role'], 'content': msg.get('content', '')})

    response = client.chat.completions.create(
        model=agent.model_name or 'gpt-4o-mini',
        messages=messages,
        temperature=agent.temperature,
        response_format={ "type": "json_object" }
    )
    usage = {
        'input': response.usage.prompt_tokens if hasattr(response, 'usage') and response.usage else 0,
        'output': response.usage.completion_tokens if hasattr(response, 'usage') and response.usage else 0,
    }
    return json.loads(response.choices[0].message.content), usage

def call_gemini(api_key, agent, system_prompt, conversation_history):
    client = google_genai.Client(api_key=api_key)
    
    # Build contents from conversation history  
    raw_contents = []
    for msg in conversation_history[-10:]:
        role = 'model' if msg['role'] == 'assistant' else 'user'
        parts = []
        if msg.get('content'):
            parts.append(genai_types.Part.from_text(text=msg['content']))
            
        if msg.get('image_url'):
            import requests
            try:
                resp = requests.get(msg['image_url'], timeout=10)
                if resp.status_code == 200:
                    mime_type = resp.headers.get('content-type', 'image/jpeg')
                    if not mime_type.startswith('image/'):
                        mime_type = 'image/jpeg'
                    parts.append(genai_types.Part.from_bytes(data=resp.content, mime_type=mime_type))
            except Exception as e:
                logger.error(f"Gemini image download error: {e}")
                
        if not parts:
            parts.append(genai_types.Part.from_text(text="[Tin nhắn trống]"))
            
        raw_contents.append((role, parts))
        
    # Gemini requires strictly alternating roles and must end with 'user'.
    merged_contents = []
    for role, parts in raw_contents:
        if not merged_contents:
            merged_contents.append({'role': role, 'parts': parts})
        elif merged_contents[-1]['role'] == role:
            merged_contents[-1]['parts'].extend(parts)
        else:
            merged_contents.append({'role': role, 'parts': parts})
            
    if merged_contents and merged_contents[-1]['role'] == 'model':
        merged_contents.append({'role': 'user', 'parts': [genai_types.Part.from_text(text="[Khách hàng đang chờ phản hồi, hãy tiếp tục tư vấn]")]})
        
    contents = [genai_types.Content(role=c['role'], parts=c['parts']) for c in merged_contents]
    
    model_name = agent.model_name or 'gemini-2.0-flash'
    # Remove 'models/' prefix if present
    if model_name.startswith('models/'):
        model_name = model_name[7:]
    
    response = client.models.generate_content(
        model=model_name,
        contents=contents,
        config=genai_types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=agent.temperature,
            response_mime_type='application/json',
        )
    )
    
    # Extract usage from Gemini response
    usage = {'input': 0, 'output': 0}
    try:
        if hasattr(response, 'usage_metadata') and response.usage_metadata:
            usage['input'] = response.usage_metadata.prompt_token_count or 0
            usage['output'] = response.usage_metadata.candidates_token_count or 0
    except:
        pass
        
    raw_text = response.text or ''
    raw_text = raw_text.strip()
    
    # Xử lý trường hợp Gemini trả về rỗng (bị safety filter hoặc quá tải)
    if not raw_text:
        raise ValueError("Gemini trả về response rỗng (có thể do safety filter hoặc quá tải)")
    
    import re
    match = re.search(r'\{.*\}', raw_text, re.DOTALL)
    if match:
        raw_text = match.group(0)
        
    try:
        return json.loads(raw_text), usage
    except Exception as e:
        raise ValueError(f"Gemini JSON Parse Error: {e}. Raw text: {raw_text[:200]}")

def call_anthropic(api_key, agent, system_prompt, conversation_history):
    client = anthropic.Anthropic(api_key=api_key)
    messages = []
    for msg in conversation_history[-10:]:
        # Anthropic uses 'user' and 'assistant' ONLY
        messages.append({'role': msg['role'], 'content': msg['content']})

    response = client.messages.create(
        model=agent.model_name or 'claude-3-5-sonnet-20240620',
        max_tokens=1024,
        temperature=agent.temperature,
        system=system_prompt,
        messages=messages
    )
    text_content = response.content[0].text
    if "```json" in text_content:
        text_content = text_content.split("```json")[1].split("```")[0]
        
    usage = {
        'input': response.usage.input_tokens if hasattr(response, 'usage') and response.usage else 0,
        'output': response.usage.output_tokens if hasattr(response, 'usage') and response.usage else 0,
    }
    return json.loads(text_content.strip()), usage

def generate_image_description(image_url: str, api_keys, provider: str = 'gemini', model_name: str = None) -> str:
    """
    Sử dụng Gemini/OpenAI Vision API để mô tả hình ảnh thành văn bản.
    api_keys: một key đơn (str) hoặc danh sách keys (list) để xoay vòng.
    """
    if isinstance(api_keys, str):
        api_keys = [api_keys]
    
    system_prompt = "Hãy mô tả thật chi tiết bức ảnh này (đây là sản phẩm gì, màu sắc, kiểu dáng, chất liệu, tính năng, hoặc nội dung chữ nếu có). Chỉ mô tả những gì thấy được trong ảnh bằng 1-2 câu ngắn gọn, không giải thích thêm."
    
    if not model_name:
        model_name = 'gemini-2.5-flash' if provider == 'gemini' else 'gpt-4o-mini'
    if model_name.startswith('models/'):
        model_name = model_name[7:]
    
    for api_key in api_keys:
        try:
            if provider == 'gemini':
                import requests
                resp = requests.get(image_url, timeout=10)
                if resp.status_code != 200:
                    return ""
                mime_type = resp.headers.get('content-type', 'image/jpeg')
                if not mime_type.startswith('image/'):
                    mime_type = 'image/jpeg'
                part = genai_types.Part.from_bytes(data=resp.content, mime_type=mime_type)
                client = google_genai.Client(api_key=api_key)

                def _call_vision(m_name):
                    r = client.models.generate_content(model=m_name, contents=[part, system_prompt])
                    return (r.text or '').strip()

                desc, _ = execute_with_model_fallback('gemini', api_key, model_name, _call_vision)
                return desc
            elif provider == 'openai':
                client = OpenAI(api_key=api_key)
                
                img_url_payload = {"url": image_url}
                try:
                    import requests
                    resp = requests.get(image_url, timeout=10)
                    if resp.status_code == 200:
                        mime_type = resp.headers.get('content-type', 'image/jpeg')
                        import base64
                        b64 = base64.b64encode(resp.content).decode('utf-8')
                        img_url_payload = {"url": f"data:{mime_type};base64,{b64}"}
                except Exception as e:
                    logger.error(f"OpenAI image download error: {e}")

                def _call_oai_vision(m_name):
                    r = client.chat.completions.create(
                        model=m_name,
                        messages=[
                            {'role': 'system', 'content': system_prompt},
                            {'role': 'user', 'content': [
                                {"type": "image_url", "image_url": img_url_payload}
                            ]}
                        ],
                        max_tokens=200
                    )
                    return r.choices[0].message.content.strip()

                desc, _ = execute_with_model_fallback('openai', api_key, model_name, _call_oai_vision)
                return desc
        except Exception as e:
            logger.warning(f"[Image Description] Key thất bại ({provider}), thử key tiếp... Lỗi: {e}")
            continue
    return ""

def generate_ai_reply(agent: AiAgent, conversation_history: list, lead_name: str):
    primary_provider = get_provider_for_model(agent.model_name)
    primary_keys = get_api_keys(agent.company, primary_provider)
    
    platforms_to_try = []
    if primary_keys:
        platforms_to_try.append((primary_provider, primary_keys, agent.model_name))
        
    # Thêm các nền tảng dự phòng
    fallback_defaults = {
        'gemini': 'gemini-2.5-flash',
        'openai': 'gpt-4o-mini',
        'anthropic': 'claude-3-5-sonnet-20240620'
    }
    
    # Ghi đè model mặc định nếu user có cài đặt fallback_model trong kho Key
    from .models import CompanyAiKey
    for p in fallback_defaults.keys():
        custom_key = CompanyAiKey.objects.filter(company=agent.company, provider=p, is_active=True).exclude(fallback_model__isnull=True).exclude(fallback_model='').order_by('-priority').first()
        if custom_key and custom_key.fallback_model:
            fallback_defaults[p] = custom_key.fallback_model
            
    for p, default_model in fallback_defaults.items():
        if p != primary_provider:
            p_keys = get_api_keys(agent.company, p)
            if p_keys:
                platforms_to_try.append((p, p_keys, default_model))
                
    if not platforms_to_try:
        logger.warning(f"No API Key configured for any provider")
        return {'error': True, 'reply': 'Hệ thống AI chưa được cấu hình bất kỳ API Key nào.', 'sentiment': 'handoff', 'summary': ''}

    json_template = agent.core_prompt_template.strip() if agent.core_prompt_template else DEFAULT_JSON_TEMPLATE
    core_rules = agent.core_system_rules.strip() if agent.core_system_rules else DEFAULT_SYSTEM_RULES

    system_prompt = f"""Bạn là {agent.name}. {agent.system_prompt}
Bạn đang chat với khách hàng (thông tin context bổ sung: {lead_name}).
{core_rules}
TRẢ LỜI BẮT BUỘC THEO ĐỊNH DẠNG JSON SAU (chỉ trả về JSON thuần túy, không bọc trong ```json...```):
{json_template}"""

    last_error = None
    original_model_name = agent.model_name

    def _invoke_provider(p_name: str, api_key: str, m_name: str):
        agent.model_name = m_name
        if p_name == 'openai':
            return call_openai(api_key, agent, system_prompt, conversation_history)
        if p_name == 'gemini':
            return call_gemini(api_key, agent, system_prompt, conversation_history)
        if p_name == 'anthropic':
            return call_anthropic(api_key, agent, system_prompt, conversation_history)
        raise ValueError(f"Unsupported provider: {p_name}")

    try:
        for current_provider, api_keys, current_model in platforms_to_try:
            for api_key in api_keys:
                try:
                    (result, usage), actual_model_used = execute_with_model_fallback(
                        current_provider,
                        api_key,
                        current_model,
                        lambda m_name, p=current_provider, k=api_key: _invoke_provider(p, k, m_name),
                    )

                    # Log usage
                    try:
                        from .models import ApiUsageLog, AiModelPricing
                        from decimal import Decimal

                        model_name_for_pricing = actual_model_used or current_model
                        if model_name_for_pricing.startswith('models/'):
                            model_name_for_pricing = model_name_for_pricing[7:]

                        input_price = 0.0
                        output_price = 0.0
                        total_cost = 0.0

                        pricing_obj = AiModelPricing.objects.filter(model_name=model_name_for_pricing).first()
                        if pricing_obj:
                            input_price = float(pricing_obj.input_price_per_1m)
                            output_price = float(pricing_obj.output_price_per_1m)
                        else:
                            pricing_obj = AiModelPricing.objects.filter(model_name__icontains=current_provider).first()
                            if pricing_obj:
                                input_price = float(pricing_obj.input_price_per_1m)
                                output_price = float(pricing_obj.output_price_per_1m)

                        total_cost = (usage.get('input', 0) * input_price / 1_000_000) + (usage.get('output', 0) * output_price / 1_000_000)
                        ApiUsageLog.objects.create(
                            company=agent.company,
                            agent=agent,
                            provider=current_provider,
                            model_name=model_name_for_pricing,
                            input_tokens=usage.get('input', 0),
                            output_tokens=usage.get('output', 0),
                            total_cost_usd=Decimal(str(total_cost))
                        )
                    except Exception as log_e:
                        logger.error(f"Failed to log API usage: {log_e}")

                    # Gắn metadata token và chi phí để caller (như LiveOrchestrator) có thể theo dõi realtime
                    if isinstance(result, dict):
                        result['_usage'] = usage
                        result['_cost_usd'] = float(total_cost)
                        result['_model'] = model_name_for_pricing
                        result['_provider'] = current_provider

                    return result
                except Exception as e:
                    last_error = e
                    logger.error(f"API Key failed for provider {current_provider}. Error: {e}")
                    continue
    finally:
        # Luôn khôi phục model_name ban đầu trên instance
        agent.model_name = original_model_name
    logger.error(f"All platforms and API Keys failed. Last error: {last_error}")
    
    # Catch quota errors
    if last_error and ('429' in str(last_error) or 'quota' in str(last_error).lower() or 'insufficient' in str(last_error).lower()):
        try:
            from notifications.models import Notification
            import json
            Notification.objects.create(
                company=agent.company,
                recipient=None, # System wide
                title="CẢNH BÁO QUOTA AI",
                message=f"Hệ thống báo lỗi hết Quota / Hết tiền đối với các API Key. Vui lòng kiểm tra lại thiết lập.",
                type='ai_error',
                related_data=json.dumps({"agent_id": agent.id, "error": str(last_error)})
            )
        except:
            pass

    # Gửi thông báo cho Sale team biết AI đã bị tắt do lỗi
    try:
        from notifications.models import Notification
        import json
        Notification.objects.create(
            company=agent.company,
            recipient=None,
            title="⚠️ AI bị tắt tự động do lỗi API",
            message=f"AI Agent '{agent.name}' không thể trả lời do tất cả các nền tảng API đều thất bại. Vui lòng kiểm tra API Key và tiếp tục trả lời khách.",
            type='ai_error',
            related_data=json.dumps({"agent_id": agent.id, "error": str(last_error)})
        )
    except:
        pass
    
    # Trả về cờ lỗi để task.py biết mà TẮT AI và ĐẢY HANDOFF - TUYỆT ĐỐI KHÔNG GỬi ra cho khách
    return {
        'error': True,
        'reply': f'[Hệ thống AI] Lỗi API Key {primary_provider.upper()}: {str(last_error)[:150]}...',
        'sentiment': 'handoff',
        'summary': ''
    }

def generate_raw_text(agent: AiAgent, prompt: str) -> str:
    """
    Gọi LLM để sinh văn bản thô (không phải JSON).
    Tự động xoay vòng qua tất cả API Keys khi key hiện tại bị lỗi (hết quota, sai key...).
    Raise Exception nếu TẤT CẢ keys đều thất bại.
    """
    primary_provider = get_provider_for_model(agent.model_name)
    primary_keys = get_api_keys(agent.company, primary_provider)
    
    platforms_to_try = []
    if primary_keys:
        platforms_to_try.append((primary_provider, primary_keys, agent.model_name))
        
    fallback_defaults = {
        'gemini': 'gemini-2.5-flash',
        'openai': 'gpt-4o-mini',
        'anthropic': 'claude-3-5-sonnet-20240620'
    }
    
    from .models import CompanyAiKey
    for p in fallback_defaults.keys():
        custom_key = CompanyAiKey.objects.filter(company=agent.company, provider=p, is_active=True).exclude(fallback_model__isnull=True).exclude(fallback_model='').order_by('-priority').first()
        if custom_key and custom_key.fallback_model:
            fallback_defaults[p] = custom_key.fallback_model
            
    for p, default_model in fallback_defaults.items():
        if p != primary_provider:
            p_keys = get_api_keys(agent.company, p)
            if p_keys:
                platforms_to_try.append((p, p_keys, default_model))
                
    if not platforms_to_try:
        raise ValueError(f"Chưa cấu hình API Key cho nhà cung cấp. Vào Cài đặt AI > API Keys để thêm.")
    
    last_error = None
    
    for current_provider, api_keys, current_model in platforms_to_try:
        for api_key in api_keys:
            try:
                if current_provider == 'openai':
                    from openai import OpenAI
                    client = OpenAI(api_key=api_key)
                    text_out, _ = execute_with_model_fallback(
                        'openai',
                        api_key,
                        current_model or 'gpt-4o-mini',
                        lambda m: client.chat.completions.create(
                            model=m,
                            messages=[{"role": "user", "content": prompt}],
                        ).choices[0].message.content,
                    )
                    return text_out
                elif current_provider == 'gemini':
                    from google import genai as google_genai
                    client = google_genai.Client(api_key=api_key)
                    gm_name = current_model or 'gemini-2.5-flash'
                    if gm_name.startswith('models/'):
                        gm_name = gm_name[7:]
                    text_out, _ = execute_with_model_fallback(
                        'gemini',
                        api_key,
                        gm_name,
                        lambda m: client.models.generate_content(model=m, contents=prompt).text,
                    )
                    return text_out
                elif current_provider == 'anthropic':
                    import anthropic
                    client = anthropic.Anthropic(api_key=api_key)
                    text_out, _ = execute_with_model_fallback(
                        'anthropic',
                        api_key,
                        current_model or 'claude-3-5-sonnet-20241022',
                        lambda m: client.messages.create(
                            model=m,
                            max_tokens=2048,
                            messages=[{"role": "user", "content": prompt}],
                        ).content[0].text,
                    )
                    return text_out
                else:
                    raise ValueError(f"Nhà cung cấp AI '{current_provider}' không được hỗ trợ.")
            except Exception as e:
                last_error = e
                logger.warning(f"[generate_raw_text] Key thất bại ({current_provider}), thử key tiếp theo... Lỗi: {e}")
                continue
    
    # Tất cả keys đều thất bại
    raise RuntimeError(f"Tất cả API Keys từ các nền tảng đều thất bại. Lỗi cuối: {str(last_error)[:200]}")


# Alias tiện ích cho các module khác
ask_ai_agent = generate_raw_text


