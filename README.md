# Relay — Lead Automation Demo

Интерактивная локальная демонстрация обработки заявок: форма и webhook → Zod → SQLite → классификация → mock-уведомление → финальный статус. Это развитие существующего Relay, а не новый проект. Personal engineering project, только синтетические данные.

## Запуск в Windows / PowerShell

Нужен Node.js **24.14+** (проверено на 24.18.0). Зависимость только одна: Zod. Docker, Supabase, API-ключи и `.env` для обычного запуска не нужны.

Первый запуск на другом компьютере:

```powershell
cd relay-lead-automation
npm ci
npm run dev
```

Для последующих запусков:

```powershell
cd relay-lead-automation
npm run dev
```

Команда запускает backend и автоматически открывает **http://localhost:3000** в браузере по умолчанию. Нажмите **Run Demo** — больше не нужен второй терминал или скрипт наполнения. Остановка: **Ctrl+C** в терминале сервера.

Не открывайте `public/index.html` вручную: приложению нужен backend. Для прямого открытия файла предусмотрен экран с инструкцией запуска. Если автоматическое открытие браузера запрещено настройками компьютера, перейдите на URL из терминала. Сообщение `.env not found. Continuing without it.` нормально: конфигурация необязательна.

Если порт занят:

```powershell
$env:PORT=3001
npm run dev
```

Откроется `http://localhost:3001`. Вернуть стандартный порт: `Remove-Item Env:PORT`. Для запуска без открытия браузера используйте `npm start`. После изменения исходников перезапустите сервер и обновите страницу; hot reload не включён.

## Демонстрация за минуту

1. Нажмите **Run Demo**. Кнопка отправляет шесть настоящих HTTP POST-запросов в `/api/leads`, а не рисует фиктивные результаты.
2. Через примерно 5 секунд на чистой базе будут **4 заявки, 3 completed, 1 failed, 3 mock receipts**.
3. У **Demo Morgan** — High priority из-за слова `Urgent` в сообщении.
4. Откройте **Demo Taylor**: первая попытка получила mock-ошибку 503, сервер назначил повтор через 3 секунды; вторая попытка завершилась. Timeline содержит оба запуска и один receipt.
5. В **Automation activity** найдите Duplicate detected и Invalid input rejected. Фильтр **Errors & retries** показывает причины отказов и повторов. **Demo Casey** демонстрирует постоянную ошибку 400: повтор не выполняется.
6. Отправьте собственную вымышленную заявку через **New Lead**: имя, email вида `jordan@example.com`, источник и сообщение. Для высокого приоритета добавьте `urgent`, `ASAP` или `срочно`. Для проверки ошибки email введите `wrong-email`: запрос действительно поступит в API и будет отклонён Zod.
7. Перезапустите сервер — заявки, этапы и receipts останутся в базе.
8. **Reset Demo Data** после подтверждения очищает только заявки, события и mock receipts. Исходники и webhook-токен не затрагиваются. При активной попытке сервер отвечает 409 и предлагает повторить сброс чуть позже.

Повторный Run Demo создаёт новую независимую партию. Дубликат внутри каждой партии использует тот же ключ и то же содержимое. Невалидный запрос оставляет безопасное событие, но не создаёт заявку. Сброс не нужен для обычного добавления новых заявок.

## Что реально работает

- Общий API для формы, демонстрационной партии и внешнего webhook.
- Строгая Zod-схема, лимит тела 8 KiB, отклонение неизвестных полей и email вне `@example.com`.
- SQLite: заявки, статус, число попыток, дедлайн retry, история этапов и mock receipts.
- Идемпотентность по ключу и нормализованному payload: повтор → 200 с прежним ID; конфликт → 409; новая заявка → 202.
- Один worker в Node.js, polling 200 ms; до трёх попыток, backoff 3 и 6 секунд для временных ошибок. Постоянные ошибки сразу завершаются failed.
- Сохранение классификации до уведомления, повтор без повторного вызова классификатора, если результат уже сохранён.
- Mock receipt и completed фиксируются в одной транзакции; одна запись receipt на lead ID.
- Восстановление `running` после аварийного перезапуска в `retrying`; число попыток не обнуляется.
- Панель опрашивает API каждую секунду, показывает до 100 последних заявок и 100 событий. Полная история выбранной заявки доступна в деталях.
- Форма, детали, журнал, фильтр ошибок, empty state, обработка offline и восстановление локальной сессии после рестарта.

## Архитектура

```text
Browser form / Run Demo                 External webhook
  session cookie + CSRF                  Bearer secret
                    \                  /
                     POST /api/leads
                       Zod validation
                 idempotency + SQLite commit
                            ↓
                 persisted queue / single worker
                            ↓
             classification → mock notification
                            ↓
                receipt + status transaction
                            ↓
                  dashboard + per-lead timeline
```

`src/core.js` содержит существующий workflow engine, схему и адаптер классификации. `src/server.js` — HTTP, локальную сессию и запуск. `public/` — HTML/CSS/JS без сборщика. API-клиент находится в `public/api.js`, сценарии демо — в `public/demo-cases.js`, подписи и общие функции отображения — в `public/presentation.js`. `test/engine.test.js` — unit и HTTP integration tests. `scripts/demo.js` оставлен как необязательный webhook smoke test, но для демонстрации он не требуется.

База: `data/leads.sqlite` внутри проекта, независимо от текущей директории запуска Node. Существующая таблица событий автоматически получает поле detail; миграция не удаляет записи. Папка `data/`, `.env` и `node_modules/` исключены из Git.

## Классификация: честная метка Demo rules

По умолчанию всё работает локально, бесплатно, без AI API:

- Категория `priority` / High: budget >= 2000 либо сообщение содержит `urgent`, `ASap` (без учёта регистра) или `срочн`.
- Иначе `qualified`, если есть `api`, `integrat` или `automat`; остальные — `nurture`. Их приоритет Normal.
- Тип заявки определяется отдельно простыми правилами: Automation → Support → Sales → General, по первому совпадению ключевых слов. Это демонстрационные правила, не обученная модель.
- В форме budget не нужен, API сохраняет поддержку необязательного поля для прежних интеграций.

Опциональный OpenAI: создайте `.env` с `PUBLIC_DEMO=false`, `CLASSIFIER=openai`, собственными `OPENAI_API_KEY` и `OPENAI_MODEL`. Модель должна поддерживать Chat Completions и `max_completion_tokens`. В UI будет **OpenAI · opt-in**. Отправляются только синтетические message и budget. При неполной конфигурации приложение запускается с Demo rules и предупреждением. При реальной ошибке настроенного API заявка получает видимый retry/failed, а не ложный успех. Timeout 10 секунд; транспортные ошибки, 429 и 5xx повторяются. `PUBLIC_DEMO` по умолчанию безопасен: только точное `false` разрешает платный режим.

Живые платные запросы не выполнялись: OpenAI adapter проверен подставными HTTP-ответами. Email/Telegram/CRM-адаптеров нет. Mock-уведомление — исключительно запись в локальной базе.

## API и безопасность

Webhook: `POST /api/leads`, заголовки `Authorization: Bearer <secret>`, `Content-Type: application/json`, `Idempotency-Key` (8–100 латинских букв, цифр, `_` или `-`).

```json
{"name":"Demo Avery","email":"avery@example.com","source":"website","message":"Please automate our demo intake","scenario":"success"}
```

`source`: website/referral/campaign/webhook. `scenario`: success/retry/failure — явная инъекция ошибки только mock-уведомления. Для повторной доставки сохраняйте ключ и payload. Новый ключ означает новую заявку, даже если email совпадает: дедупликация контактов по email не заявляется.

Секрет автоматически создаётся в `data/webhook-token.txt` (не выводится в консоль и не передаётся frontend). Можно задать собственный WEBHOOK_TOKEN длиной от 24 символов в `.env`. В Windows защищайте папку правами своей учётной записи; Unix mode не заменяет Windows ACL.

Кнопки используют локальную HttpOnly/SameSite=Strict cookie + CSRF token + проверку Origin. Host ограничен loopback с текущим портом, CORS не включён. Это локальная demo-сессия, не полноценная система пользователей.

Endpoints:

| Endpoint | Доступ и назначение |
|---|---|
| GET /api/session | Локальная сессия и CSRF, без webhook-секрета |
| POST /api/leads | Bearer webhook или локальная сессия + CSRF + Origin |
| GET /api/dashboard | Локальная сессия; синтетические имена и сводка |
| GET /api/leads/:id | Локальная сессия; синтетический payload, история и receipt |
| POST /api/reset | Только локальная сессия + CSRF + Origin, body `{"confirm":"reset-demo-data"}` |
| GET /api/status | Без сессии, техническая сводка без имён, email и сообщений |

В stdout и событиях только ID, коды и контролируемые причины. Поля заявки, токены и сырые ответы/исключения провайдеров не логируются. В самой базе и защищённой карточке заявки синтетические данные сохраняются. Ввод вставляется в DOM через textContent, без HTML-интерполяции.

## Проверки и скриншоты

```powershell
cd relay-lead-automation
npm test
```

13 тестов: duplicate/conflict, Zod, retry/backoff/exhaustion, постоянная ошибка, восстановление interrupted jobs, защита public-demo от OpenAI, mocked API failures, настоящий localhost HTTP, browser-session/CSRF/Host, reset, urgent priority/details и сохранение completed/pending jobs после reopen. Обновлённый интерфейс проверен в Edge на ширинах от 320 до 1440 px.

Скриншоты интерфейса: `docs/screenshots/dashboard.jpg`, `retry-details.jpg`, `mobile.jpg`. Для повторного снимка нажмите Reset Demo Data → Run Demo, дождитесь 3 completed / 1 failed; выберите фильтр ошибок или откройте Demo Taylor. Скриншоты не содержат API-ключей или реальных клиентских данных.

## Ограничения

Локальный demo-сервер привязан к 127.0.0.1. Один процесс/worker; не запускайте две копии с одной базой. Нет публичного deployment, TLS, multi-user auth, rate limiting, retention, мониторинга или распределённого locking. Не публикуйте этот сервер напрямую в интернет. Names/messages должны быть вымышленными: `@example.com` проверяется, но произвольный текст нельзя автоматически доказать синтетическим. История растёт до ручного сброса. Нет ручного повторного запуска permanently failed заявки; можно отправить новую с новым ключом. При аварии во время вызова OpenAI повтор может вызвать дополнительный платный запрос. Транзакционность локального mock receipt не обещает exactly-once доставку внешних сообщений.

Прямой `file://` экран проверен по коду, но не в браузере: инструмент браузерной проверки разрешает только HTTP/HTTPS. Основной сценарий через npm run dev и localhost лично проверен в Chrome.

## Upwork Portfolio (under 600 characters)

Built an interactive lead automation demo with a validated form and authenticated webhook, SQLite persistence, rules-based classification, priority routing and mock follow-ups. Added idempotency protection, automatic retries, an activity log and per-lead timelines. Verified HTTP endpoints, browser interactions and persistence after restart. Optional OpenAI adapter; disabled by default. Personal engineering project using synthetic data, not a client delivery.
