# تشغيل Energya Quotation على سيرفر Windows بـ Docker (عن طريق WSL)

**دي نسخة تجربة**، مش للشغل الفعلي مع عملاء. رقم الـ commit في ملف `VERSION.txt`.

- فيها 10 كابلات تجريبية (99000001 لـ 99000010) بالـ BOM والـ TDS والدرامات والأسعار، ومعاها عروض و5 Sales Orders تجريبية.
- الإيميل مقفول طالما `MAIL_TRANSPORT` فاضي.
- الباسوردات مش جوه الملف المضغوط. هي في `energya-trial-docker.env` وفي ملف الباسوردات اللي معاه.
- **مش محتاج** Node ولا PostgreSQL على السيرفر. محتاج Docker وإنترنت أول مرة.

## صفر: اعرف نوع Docker اللي عندك

افتح PowerShell **بنفس حساب Windows اللي ركّب Docker** (توزيعات WSL بتظهر لصاحبها بس):

```powershell
wsl -l -v
docker info --format "{{.OperatingSystem}} | {{.OSType}}"
```

| اللي يظهر | النوع |
| --- | --- |
| `Docker Desktop \| linux` | **أ: Docker Desktop.** الأوامر تتكتب في PowerShell. |
| رسالة إن `docker` مش معروف | **ب: Docker جوه توزيعة Linux.** (اتأكد بالأمر اللي تحت) |

في النوع ب، خد اسم التوزيعة من `wsl -l -v` (مثلاً `Ubuntu`، ولو اسمها غيره بدّله في كل الأوامر):

```powershell
wsl -d Ubuntu --exec docker info --format "{{.OperatingSystem}} {{.OSType}}"
```

لازم تظهر `linux`. وبعدين في النافذة اللي هتشتغل فيها (PowerShell للنوع أ، أو التوزيعة للنوع ب):

```
docker compose version
docker buildx version
```

الاتنين لازم يطبعوا رقم نسخة.

## لو على السيرفر كونتينرات تانية

```
docker ps -a
docker volume ls
```

- البرنامج ده كل حاجته باسم `energya-server`. لو لقيت كونتينرات أو volumes بالاسم ده قبل ما تركّب، اقف: فيه تركيب سابق.
- البورت 3860: لو مشغول، اختار غيره في `APP_PORT`. تتأكد بالأمر `Get-NetTCPConnection -LocalPort 3860 -State Listen` في PowerShell.
- القاعدة مش مفتوحة على أي بورت، فمش هتتعارض مع PostgreSQL تاني.
- **متعملش `docker system prune` ولا `docker stop` لحاجة مش بتاعة البرنامج، ولا `wsl --shutdown`** (ده بيوقف كل الكونتينرات اللي في WSL).

## تجهيز الملفات

حط الزيب و `energya-trial-docker.env` في `C:\Energya`.

### النوع أ (PowerShell)

```powershell
cd C:\Energya
Expand-Archive .\energya-quotation-trial-*.zip -DestinationPath .
cd .\energya-quotation
Copy-Item ..\energya-trial-docker.env .env
```

قيمتين عشوائيتين (شغّل السطر مرتين):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
```

وبعدين `notepad .env`.

### النوع ب (جوه التوزيعة)

افتح التوزيعة بالأمر `wsl -d Ubuntu`. حط البرنامج في ملفات Linux نفسها، **مش تحت `/mnt/c`**:

```bash
mkdir -p ~/energya && cd ~/energya
python3 -m zipfile -e /mnt/c/Energya/energya-quotation-trial-*.zip .
cd energya-quotation
cp /mnt/c/Energya/energya-trial-docker.env .env
sed -i 's/\r$//' .env
openssl rand -hex 32
openssl rand -hex 32
nano .env
```

لو أوامر `docker` طلعت `permission denied`، اكتب `sudo` قبلها.

### في `.env` (النوعين)

حط قيمة عشوائية في `JWT_SECRET` والتانية في `POSTGRES_PASSWORD`. لو محتاج بورت تاني غيّر `APP_PORT`.

## التركيب (أول مرة، نفس الأوامر للنوعين)

ابني البرنامج:

```
docker compose -f docker-compose.server.yml build app
```

حمّل بيانات التجربة (**مرة واحدة بس**، وقبل أول تشغيل). المفروض ينتهي بسطر `== trial data loaded`:

```
docker compose -f docker-compose.server.yml run --rm app sh docker/loadTrial.sh
```

شغّل، واتأكد إن `app` حالته `healthy`:

```
docker compose -f docker-compose.server.yml up -d
docker compose -f docker-compose.server.yml ps
```

على السيرفر نفسه افتح `http://localhost:3860/login`.

**الدخول:** الأدمن `admin@energya.com` بباسورد `ADMIN_SEED_PASSWORD`. باقي الحسابات بباسورد `TEST_ACCOUNTS_PASSWORD`، وأساميها في ملف الباسوردات.

## زمايلك يفتحوه من أجهزتهم

في الحالتين افتح البورت في جدار الحماية (PowerShell **كـ Administrator**):

```powershell
New-NetFirewallRule -DisplayName "Energya Quotation" -Direction Inbound -Protocol TCP -LocalPort 3860 -Action Allow -Profile Domain,Private
```

وعنوان السيرفر:

```powershell
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Format-Table IPAddress, InterfaceAlias
```

ومن جهاز زميل: `http://<عنوان السيرفر>:3860/login`. الرابط `http` من غير تشفير، فهو للتجربة جوه الشبكة الداخلية بس.

**النوع أ:** Docker Desktop بيوصّل البورت لوحده، فمفيش خطوة تانية.

**النوع ب:** الشبكة مبتوصلش لـ WSL لوحدها. الملف `start-energya-wsl.ps1` (جوه الزيب) بيوصّل البورت، وبيخلي التوزيعة شغالة. انسخه من التوزيعة:

```bash
cp ~/energya/energya-quotation/start-energya-wsl.ps1 /mnt/c/Energya/
```

وشغّله من PowerShell **كـ Administrator** (سيب النافذة مفتوحة وجرّب من جهاز زميل، وبعدين اعمل المهمة اللي تحت):

```powershell
powershell -ExecutionPolicy Bypass -File C:\Energya\start-energya-wsl.ps1 -Distro Ubuntu -Port 3860
```

(لو السيرفر متظبط أصلاً على `networkingMode=mirrored` في `.wslconfig`، الملف مش هيعمل توصيل. ساعتها الـ IT يفتح البورت بأمر `New-NetFirewallHyperVRule` من [دليل Microsoft](https://learn.microsoft.com/en-us/windows/wsl/networking).)

## بعد ما السيرفر يعيد التشغيل

الكونتينرات بترجع لوحدها **أول ما Docker نفسه يشتغل**.

### النوع أ

من Settings ثم General فعّل **Start Docker Desktop when you sign in**. Docker Desktop **مش بيشتغل غير لما حد يعمل sign in**، فبعد أي ريستارت لازم حد يدخل على السيرفر. لو ده مش مقبول، اطلب من الـ IT يشتغلوا بالنوع ب. (وللـ IT: Docker Desktop محتاج اشتراك مدفوع في الشركات الكبيرة.)

### النوع ب (من غير ما حد يعمل sign in)

1. جوه التوزيعة، اتأكد إن Docker بيقوم مع التوزيعة: `systemctl is-enabled docker` لازم يطبع `enabled`. لو لأ: `sudo systemctl enable docker`. ولو `systemctl` مش شغال، الـ IT يضيف في `/etc/wsl.conf` سطرين `[boot]` و `systemd=true`. ده محتاج إعادة تشغيل التوزيعة، وبيوقف كل الكونتينرات اللي فيها، فاتفق مع أصحابها الأول.
2. اعمل مهمة تشتغل مع بداية Windows (PowerShell **كـ Administrator**، بنفس الحساب اللي عنده التوزيعة). هيطلب باسورد الحساب، وWindows بيخزّنه للمهمة:

```powershell
$cred = Get-Credential "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File C:\Energya\start-energya-wsl.ps1 -Distro Ubuntu -Port 3860"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "Energya Quotation" -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -User $cred.UserName -Password $cred.GetNetworkCredential().Password
Start-ScheduledTask -TaskName "Energya Quotation"
```

3. **الاختبار المهم:** أعد تشغيل السيرفر، **ومتعملش sign in**، وبعد كام دقيقة افتح الرابط من جهاز تاني. الخطوة دي لسه متجرّبتش.

## الذاكرة

WSL بياخد بشكل افتراضي نص ذاكرة الجهاز. شوف المتاح لـ Docker (بالبايت): `docker info --format "{{.MemTotal}}"`. أول بناء محتاج حوالي 4 GB فاضيين. لو وقف برسالة `heap out of memory` أو `killed`، زوّد الحد في ملف `C:\Users\<المستخدم>\.wslconfig`:

```
[wsl2]
memory=8GB
```

التغيير مش بيتطبق غير بعد `wsl --shutdown`، وده **بيوقف كل الكونتينرات على السيرفر**. اعمله بس لو محتاج، وبعد ما تتفق مع أصحابها.

## البيانات فين

القاعدة والملفات المرفوعة في Docker volumes (`energya-server_database` و `energya-server_files`) جوه WSL.

- متغيّرهمش لفولدرات Windows أو `/mnt/c`: القاعدة هتبقى بطيئة وممكن متقومش.
- **متستخدمش** `down -v`، ولا `wsl --unregister`، ولا Reset أو Purge data في Docker Desktop. كلهم بيمسحوا البيانات.

## التشغيل اليومي

```
docker compose -f docker-compose.server.yml ps
docker compose -f docker-compose.server.yml logs --tail 100 app
docker compose -f docker-compose.server.yml restart
docker compose -f docker-compose.server.yml down
docker compose -f docker-compose.server.yml up -d
```

البيانات بتفضل بعد `restart` و `down`.

## Backup

أوامر **النوع أ** اتجربت على Docker Desktop: backup، ومسح كامل، وبعدين restore، ورجعت كل البيانات والملفات. أوامر **النوع ب لسه متجرّبتش**، فجرّبها مرة على التركيب الجديد قبل ما تعتمد عليها.

### النوع أ (PowerShell)

```powershell
$d = "C:\Energya\backup\" + (Get-Date -Format yyyyMMdd-HHmm); New-Item -ItemType Directory -Force $d | Out-Null
docker compose -f docker-compose.server.yml exec -T db pg_dump -U energya -Fc -f /tmp/db.dump energya_trial
docker compose -f docker-compose.server.yml cp db:/tmp/db.dump "$d\db.dump"
docker compose -f docker-compose.server.yml cp app:/app/.storage "$d\files"
Copy-Item .env "$d\env.txt"
```

### النوع ب (جوه التوزيعة)

```bash
d=~/energya-backup/$(date +%Y%m%d-%H%M); mkdir -p "$d"
docker compose -f docker-compose.server.yml exec -T db pg_dump -U energya -Fc -f /tmp/db.dump energya_trial
docker compose -f docker-compose.server.yml cp db:/tmp/db.dump "$d/db.dump"
docker compose -f docker-compose.server.yml cp app:/app/.storage "$d/files"
cp .env "$d/env.txt"
mkdir -p /mnt/c/Energya/backup && cp -r "$d" /mnt/c/Energya/backup/
```

انسخ الـ backup لجهاز تاني. ملف `env.txt` فيه باسوردات، فاحفظه في مكان مقفول.

## Restore

بيمسح البيانات الحالية ويرجّع بيانات الـ backup. اكتب مكان الفولدر في أول سطر.

### النوع أ (PowerShell)

```powershell
$d = "C:\Energya\backup\<التاريخ>"
docker compose -f docker-compose.server.yml stop app worker
docker compose -f docker-compose.server.yml cp "$d\db.dump" db:/tmp/db.dump
docker compose -f docker-compose.server.yml exec -T db pg_restore -U energya -d energya_trial --clean --if-exists /tmp/db.dump
docker compose -f docker-compose.server.yml cp "$d\files\." app:/app/.storage
docker compose -f docker-compose.server.yml run --rm --user root app chown -R eland:eland /app/.storage
docker compose -f docker-compose.server.yml up -d
```

### النوع ب (جوه التوزيعة)

```bash
d=~/energya-backup/<التاريخ>
docker compose -f docker-compose.server.yml stop app worker
docker compose -f docker-compose.server.yml cp "$d/db.dump" db:/tmp/db.dump
docker compose -f docker-compose.server.yml exec -T db pg_restore -U energya -d energya_trial --clean --if-exists /tmp/db.dump
docker compose -f docker-compose.server.yml cp "$d/files/." app:/app/.storage
docker compose -f docker-compose.server.yml run --rm --user root app chown -R eland:eland /app/.storage
docker compose -f docker-compose.server.yml up -d
```

## نسخة جديدة من البرنامج

خد backup، وفك الزيب الجديد مكان القديم، وسيب ملف `.env`، وبعدين:

```
docker compose -f docker-compose.server.yml up -d --build
```

## لو البناء وقف برسالة `TLS: server certificate not trusted`

معناها إن شبكة الشركة بتفحص الاتصالات. اطلب من الـ IT ملف شهادة الشركة (PEM)، وحطه جنب البرنامج باسم `company-ca.pem`، وابني بالأمر ده بدل `build app`:

```
docker build --secret id=corp_ca,src=company-ca.pem -t energya-server:trial .
```

لو `npm` كمان مش واصل، زوّد `--build-arg NPM_CONFIG_REGISTRY=<عنوان الـ mirror>`.

## قبل أي استخدام حقيقي

- ابدأ بتركيب جديد من غير خطوة تحميل بيانات التجربة، وغيّر كل الباسوردات.
- حط HTTPS قدام البرنامج واكتب `TRUST_PROXY=1`.
- الكابلات الجديدة اللي بتيجي من استيراد الـ Master Data بتستنى موافقة مدير المكتب الفني أو الـ Section Head (Technical Office ثم Cable import) قبل ما حد يستخدمها أو يسعّرها.
- لما تفعّل الإيميل، استخدم `MAIL_ALLOWED_RECIPIENTS` الأول.
