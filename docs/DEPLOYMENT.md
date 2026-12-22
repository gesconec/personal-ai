# Инструкция Codex: самостоятельное развертывание

Пользователь сообщил, что разрешает управление компьютером и в Яндекс Браузере авторизованы GitHub и Cloudflare. Используй предоставленные именно в твоей сессии инструменты. Наличие сессии браузера не означает наличие CLI token или разрешение читать cookies. Если управление недоступно — продолжай локально и точно опиши blocker.

1. Проверь рабочую папку, git status, Node, package manager, доступные CLI. Создай новую папку, не меняй старый IrthinAI. Скопируй этот пакет. Выбери свободное имя (предложение personal-ai) и зафиксируй его. Не переиспользовать чужой проект. Через GitHub UI или gh с легитимной авторизацией создай PRIVATE repo, проверь visibility до push. Минимальные scopes, не публиковать конфиденциальное. Настрой .gitignore и lockfile, CI lint/typecheck/test на pull request. Зафиксируй baseline.
2. Cloudflare UI/CLI: проверь аккаунт и доступность ресурсов без платного апгрейда. Используй официальный текущий CLI и документацию (Wrangler либо его поддерживаемый преемник). OAuth login через браузер при необходимости. Создай выделенные staging Worker, D1, Vectorize и AI binding. Названия с префиксом проекта и окружением. Подтверди размерность реальным тестовым embedding до создания индекса; cosine и metadata indexes до upsert. Не удаляй имеющиеся индексы при несовпадении размерности. Не создавать R2/Queues/платежные настройки, если требуется биллинг или неподтвержденная платная услуга. Cron outbox с ограниченными пачками. Запиши resource IDs и binding names в конфигурацию (не secrets).
3. DeepSeek: DEEPSEEK_API_KEY, DEEPSEEK_MODEL, optional base URL с allowlist. Не искать ключ по чужим файлам, не читать browser password store. Если пользователь не предоставил ключ в безопасное хранилище, выполнить тесты на mock; попросить ввести ключ через secret CLI/Cloudflare UI, не в git и не в обычный чат. Аналогично OWNER_API_SECRET: сгенерировать криптографически, передать владельцу безопасным способом, не печатать в отчет. Для локальных тестов использовать отдельные фиктивные значения. Не проверять квоты DeepSeek.
4. Локальные migrations → test → staging migrations (только выделенная БД) → deploy → authenticated synthetic smoke. Health публичный только с минимальным статусом. CI deploy только с минимально необходимыми account/project permissions; отдельный staging, production по приемке. Не автоматизировать разрушительные миграции. При ошибке остановить соответствующий шаг, сохранить данные, описать rollback. Не обещать, что rollback кода откатывает БД.
5. Backup: подготовить зашифрованный экспорт и restore drill в отдельную локальную БД. Для Google Drive получить отдельно разрешение пользователя на авторизацию, не считать ее имеющейся. Не отправлять данные на сторонний диск без разрешения. До этого ежедневный независимый backup не считается готовым. Не хранить ключ восстановления вместе с бэкапом.
6. Перед реальными данными: отчет M0–M4, commit SHA, URL staging, фактические команды и результаты, метрики, стоимость/ограничения инфраструктуры без исследования квот DeepSeek, список невыполненного, способ restore. Не выполнять production switch до выполнения критериев приемки и согласования с владельцем. Не удалять старый проект.

## Документация поставщиков
- https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository
- https://developers.cloudflare.com/workers/
- https://developers.cloudflare.com/d1/
- https://developers.cloudflare.com/vectorize/get-started/intro/
- https://developers.cloudflare.com/vectorize/get-started/embeddings/
- https://developers.cloudflare.com/workers-ai/
- https://developers.cloudflare.com/workers/wrangler/configuration/
- https://developers.cloudflare.com/workers/configuration/secrets/
- https://api-docs.deepseek.com/api/create-chat-completion/
- https://api-docs.deepseek.com/guides/json_mode/

Проверить актуальные CLI команды и возможности перед использованием; ссылки на документацию не означают подтверждение доступа или бесплатности конкретного аккаунта.
