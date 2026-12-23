# Life OS 3.0

[Тестовый сайт](https://personal-ai-memory-staging.konungatt.workers.dev/) работает для одного владельца. На основном компьютере запустите tools/open-life.cmd и введите одноразовый код. Пока используйте только вымышленные сведения.

[ТЗ](docs/LIFE_OS_SPEC.md) · [Статус](docs/PROJECT_STATUS.md) · [План](docs/ROADMAP.md) · [Архитектура](docs/ARCHITECTURE.md) · [Память](docs/MEMORY_ENGINE.md) · [Схема](docs/DATABASE_SCHEMA.md) · [Безопасность](docs/SECURITY.md) · [Восстановление](docs/BACKUP_AND_RESTORE.md) · [Проверки](docs/TEST_REPORT.md) · [Изменения](docs/CHANGELOG.md)

Для сборки используйте Node 22.22 и npm ci --ignore-scripts. Команды npm run build, npm run check и npm run smoke собирают сайт, проверяют исходники и локальный Worker. Для npm run test:web нужен Edge либо путь к Chromium в BROWSER_PATH. Команда npm run languages использует локальные модели из model.ps1 и проверяет русский, английский и грузинский.
