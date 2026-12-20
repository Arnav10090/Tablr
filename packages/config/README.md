# Configuration

Environment variables are validated with Zod on import. Redis is optional; adapters use an in-process/PostgreSQL development fallback when it is not configured. Never put secrets in `.env.example`.
