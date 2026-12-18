#!/bin/bash
# CRM SaaS - Auto Deploy Script for Ubuntu VPS (22.04/24.04)
# Make sure to run this script as root! (sudo bash deploy_vps.sh)
#
# ⚠⚠⚠  CANH BAO QUAN TRONG  ⚠⚠⚠
# Script nay CHI dung cho lan CAI DAT DAU TIEN tren VPS TRONG.
# Script nay se XOA SACH TOAN BO DU LIEU database hien tai (lenh flush).
# DE CAP NHAT code moi len VPS dang chay, hay dung: sudo bash update_vps.sh
# ⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠⚠

echo "=========================================================="
echo "      🚀 KHOI TAO HE THONG CRM SAAS (ONE-CLICK) 🚀"
echo "=========================================================="

# 1. Kiem tra quyen root
if [ "$EUID" -ne 0 ]; then
  echo "Vui long chay script voi quyen root (sudo bash deploy_vps.sh)"
  exit
fi

# 2. Tao SWAP 4GB tranh loi sap server (Danh cho VPS yeu)
if [ ! -f /swapfile ]; then
    echo "=> Dang tao 4GB RAM ao (SWAP) de dam bao he thong muot ma..."
    fallocate -l 4G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' | tee -a /etc/fstab
else
    echo "=> SWAP da ton tai, bo qua buoc tao RAM ao."
fi

# 3. Cap nhat va Cai dat cac goi can thiet
echo "=> Cap nhat he thong va cai dat cong cu co ban..."
apt-get update -y
apt-get install -y curl wget git nginx certbot python3-certbot-nginx

# Cai Docker neu chua co (phien ban moi da bao gom docker compose plugin)
if ! command -v docker &> /dev/null; then
    echo "=> Dang cai dat Docker..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sh get-docker.sh
fi

# Cai Node.js 20.x de build Frontend
if ! command -v node &> /dev/null; then
    echo "=> Dang cai dat Node.js 20..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
fi

# 4. Lay Ten mien va cau hinh API URL
echo "=========================================================="
read -p "Nhap Ten mien cua ban (Vd: crm.congty.com). Neu chua tro IP thi nhap IP cua VPS: " DOMAIN

if [[ "$DOMAIN" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    PROTOCOL="http"
else
    PROTOCOL="https"
fi

echo "VITE_API_URL=$PROTOCOL://$DOMAIN/api/" > frontend/.env.production

# Tu dong cau hinh .env cho VPS
if [ ! -f .env ]; then
    echo "=> Khong tim thay file .env, dang khoi tao tu .env.example..."
    cp .env.example .env
fi

# Tu dong tao random SECRET_KEY va DB_PASSWORD an toan neu chua duoc set (hoac dang la mac dinh)
RANDOM_SECRET=$(cat /dev/urandom | tr -dc 'a-zA-Z0-9' | fold -w 50 | head -n 1)
RANDOM_DB_PASS=$(cat /dev/urandom | tr -dc 'a-zA-Z0-9' | fold -w 16 | head -n 1)
sed -i "s|^SECRET_KEY=your_secret_key_here_change_in_production|SECRET_KEY=$RANDOM_SECRET|g" .env
sed -i "s|^DB_PASSWORD=secure_password_change_me|DB_PASSWORD=$RANDOM_DB_PASS|g" .env

sed -i "s|^SITE_URL=.*|SITE_URL=$PROTOCOL://$DOMAIN|g" .env
sed -i "s|^VITE_API_URL=.*|VITE_API_URL=$PROTOCOL://$DOMAIN|g" .env
sed -i "s|^ALLOWED_HOSTS=.*|ALLOWED_HOSTS=$DOMAIN,localhost,127.0.0.1|g" .env
sed -i "s|^DEBUG=.*|DEBUG=False|g" .env

# Cap quyen cho Nginx doc thu muc du an & chuan bi thu muc media (appuser uid=1000)
chmod 711 /root 2>/dev/null || true
mkdir -p backend/media/products backend/media/products/templates backend/media/uploads backend/media/company_signatures
chown -R 1000:1000 backend/media
chmod -R 775 backend/media

# Tu dong nhan dien lenh docker compose phu hop voi moi doi Ubuntu
if command -v docker-compose &> /dev/null; then
    DOCKER_CMD="docker-compose"
else
    DOCKER_CMD="docker compose"
fi

# 5. Khoi dong Backend bang Docker
echo "=> Dang khoi chay Backend (Django, Redis, Postgres, Celery)..."
mkdir -p backend/postgres_data
$DOCKER_CMD up -d --build

# Cho Container crm_web & Database san sang
echo "=> Dang cho container crm_web khoi dong..."
RETRIES=30
until docker exec crm_web echo "ready" > /dev/null 2>&1; do
    RETRIES=$((RETRIES - 1))
    if [ "$RETRIES" -le 0 ]; then
        echo "❌ Loi: container crm_web khong khoi dong duoc sau 60 giay!"
        docker logs crm_web --tail 30
        exit 1
    fi
    sleep 2
done
echo "✅ Container crm_web da san sang!"

echo "=> Cap nhat Database, Nap du lieu dong bo & Phan quyen..."
docker exec -i crm_web python manage.py migrate --no-input
docker exec -i crm_web python load_sync_data.py
docker exec -i crm_web python manage.py seed_permissions
docker exec crm_web python -c "import pywebpush; print('✅ Web Push (pywebpush) san sang!')"

# 6. Build Frontend
echo "=> Dang bien dich giao dien Frontend (ReactJS + PWA)..."
cd frontend
npm install
npm run build
cd ..
chmod -R 755 $(pwd)/frontend/dist

# 7. Cau hinh Nginx
echo "=> Dang cau hinh Nginx Web Server..."
cat > /etc/nginx/sites-available/crm <<EOF
server {
    listen 80;
    server_name $DOMAIN;

    # Cho phep tai len file toi da 50MB
    client_max_body_size 50M;

    # Bat GZIP de giam dung luong load web
    gzip on;
    gzip_disable "msie6";
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_buffers 16 8k;
    gzip_http_version 1.1;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript application/vnd.ms-fontobject application/x-font-ttf font/opentype image/svg+xml image/x-icon;

    # Phuc vu file tinh cua React
    location / {
        root $(pwd)/frontend/dist;
        index index.html;
        try_files \$uri \$uri/ /index.html;
    }

    # WebSocket Real-time (Chat & Thong bao)
    location /ws/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }

    # Chuyen huong cac request API ve Django Backend (Docker port 8000)
    location ~ ^/(api|sys-admin|media|static)/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

ln -sf /etc/nginx/sites-available/crm /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
systemctl restart nginx

# 8. Cai dat SSL (HTTPS)
if [[ "$DOMAIN" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "=> Ban dang dung IP ($DOMAIN), bo qua cai dat SSL."
else
    echo "=> Dang cai dat chung chi bao mat SSL (HTTPS) cho ten mien $DOMAIN..."
    certbot --nginx -d $DOMAIN --non-interactive --agree-tos -m admin@$DOMAIN
fi

# Dam bao location /ws/ co mat tren ca block port 80 va block SSL 443
if [ -f scripts/patch_vps_nginx.py ]; then
    python3 scripts/patch_vps_nginx.py || true
fi

echo "=========================================================="
echo "🎉 XIN CHUC MUNG! HE THONG DA CAI DAT THANH CONG!"
echo "Truy cap he thong tai: $PROTOCOL://$DOMAIN"
echo "Tai khoan quan tri mac dinh da duoc khoi phuc tu sync_data.json"
echo "=========================================================="
