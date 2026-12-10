// Carregado antes dos testes: nada de rede e nenhuma variável de provedor.
for (const key of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[key];

globalThis.fetch = (() => {
  throw new Error("acesso à rede bloqueado nos testes");
}) as typeof fetch;
