# Life OS 3.0

На странице входа или в настройках выберите «Установить Life OS». На iPhone в Safari нажмите «Поделиться» → «На экран Домой». Для доступа к данным требуется интернет.

В меню «Остальные» доступны «Финансы» и «Гараж», если вы ещё не перенесли их в основное меню. Добавьте автомобиль и нажмите «Расход» на карточке, чтобы связать операцию с машиной.

В разделе «Настройки → Модель ассистента» можно подключить свой ключ DeepSeek, Gemini или OpenAI. После успешной проверки выбранная модель отвечает на сайте и в Telegram. [Настройка и хранение ключей](docs/adr/0013-model-settings.md).

[Тестовый сайт](https://personal-ai-memory-staging.konungatt.workers.dev/) работает для одного владельца. На странице входа введите пароль. Для восстановления используйте пункт «Войти по одноразовому коду» и `tools/open-life.cmd` на основном компьютере. Пока используйте только вымышленные сведения.

[ТЗ](docs/LIFE_OS_SPEC.md) · [Статус](docs/PROJECT_STATUS.md) · [План](docs/ROADMAP.md) · [Архитектура](docs/ARCHITECTURE.md) · [Память](docs/MEMORY_ENGINE.md) · [Схема](docs/DATABASE_SCHEMA.md) · [Безопасность](docs/SECURITY.md) · [Восстановление](docs/BACKUP_AND_RESTORE.md) · [Проверки](docs/TEST_REPORT.md) · [Изменения](docs/CHANGELOG.md)

Для сборки используйте Node 22.22 и npm ci --ignore-scripts. Команды npm run build, npm run check и npm run smoke собирают сайт, проверяют исходники и локальный Worker. Для npm run test:web нужен Edge либо путь к Chromium в BROWSER_PATH. Команда npm run languages использует локальные модели из model.ps1 и проверяет русский, английский и грузинский.
