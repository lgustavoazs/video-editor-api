import { existsSync } from "node:fs";
import { join } from "node:path";
import { demoNames, renderDemo } from "@video-editor/engine";

/** Versão das demonstrações: subir quando o visual delas mudar (gera de novo no próximo início). */
const DEMOS_VERSION = "v1";

/**
 * Vídeos de demonstração do editor (cada transição e cada efeito do cartão entre itens).
 * Gerados uma vez por servidor e guardados no volume; um pedido de um nome ainda não
 * gerado espera a geração só daquele vídeo.
 */
export class DemoLibrary {
  private readonly dir: string;
  private readonly pending = new Map<string, Promise<string>>();
  /** Demonstrações que falharam na geração (nome → mensagem), para o diagnóstico. */
  readonly failed = new Map<string, string>();

  constructor(
    dataDir: string,
    private readonly assets: { lutsDir: string; fontsDir: string },
  ) {
    this.dir = join(dataDir, "demos", DEMOS_VERSION);
  }

  /** Resumo para o diagnóstico: quantas existem no volume e quais falharam. */
  status(): { ready: number; total: number; failed: string[] } {
    const names = demoNames();
    return {
      ready: names.filter((n) => existsSync(join(this.dir, `${n}.mp4`))).length,
      total: names.length,
      failed: [...this.failed.keys()],
    };
  }

  has(name: string): boolean {
    return demoNames().includes(name);
  }

  /** Caminho do vídeo, gerando-o se preciso. */
  file(name: string): Promise<string> {
    const out = join(this.dir, `${name}.mp4`);
    if (existsSync(out)) return Promise.resolve(out);
    const running = this.pending.get(name);
    if (running) return running;
    const job = renderDemo(name, out, this.assets)
      .then(() => out)
      .finally(() => this.pending.delete(name));
    this.pending.set(name, job);
    return job;
  }

  /** Gera todas as que faltam, uma por vez (no início do servidor, em segundo plano). */
  async warmup(onError: (name: string, err: unknown) => void): Promise<number> {
    let made = 0;
    for (const name of demoNames()) {
      if (existsSync(join(this.dir, `${name}.mp4`))) continue;
      try {
        await this.file(name);
        made++;
      } catch (err) {
        this.failed.set(name, err instanceof Error ? err.message : String(err));
        onError(name, err);
      }
    }
    return made;
  }
}
