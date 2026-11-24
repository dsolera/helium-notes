interface Health {
  status: string;
  version: string;
}

async function showStatus(): Promise<void> {
  const el = document.getElementById("status");
  if (!el) return;

  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const health = (await res.json()) as Health;
    el.textContent = `${health.status} (version ${health.version})`;
  } catch (err) {
    el.textContent = `unreachable (${err instanceof Error ? err.message : String(err)})`;
  }
}

void showStatus();
