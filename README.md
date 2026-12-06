# Продлёнка

Прототип автопилота платёжных исключений на API и MCP ЮKassa.

Сейчас реализован только read-only integration preflight. Он не создаёт платежи и не изменяет данные магазина.

## Документы

- `Продлёнка — рабочий brief для Kimi Code.md` — продуктовый brief;
- `ARCHITECTURE.md` — согласованная рабочая архитектура;
- `YOOKASSA.md` — возможности и ограничения ЮKassa по официальной документации.

## Запуск preflight

Нужен Node.js 22 или новее.

```bash
npm install
cp .env.example .env
```

Заполнить как минимум `YOOKASSA_SHOP_ID`, `YOOKASSA_SECRET_KEY` и `YOOKASSA_MCP_TOKEN` в локальном `.env`. Файл исключён из Git.

```bash
npm run preflight:api   # Basic Auth и безопасное чтение списка платежей
npm run preflight:mcp   # MCP tools/list и фактические схемы инструментов
npm run preflight       # обе проверки
npm run typecheck
npm run build
```

Остальные переменные из `.env.example` понадобятся на следующих этапах. Секреты не выводятся в консоль; payload списка платежей не логируется.

## jj и GitHub

Репозиторий использует colocated Git + jj. Изменения описываются и коммитятся через jj; `git commit` не нужен.

Пример публикации текущего описанного change в GitHub branch `dev`:

```bash
jj describe -m "Описание изменения"
jj bookmark set dev -r @
jj git push --remote origin --bookmark dev
jj new
```

Команда push выполняется только отдельно и явно, когда нужно опубликовать работу.
