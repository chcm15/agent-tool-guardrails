import type { Args, ToolSpec } from "./types.ts";

/** Ferramentas do atendimento de uma biblioteca comunitária fictícia. */
export const TOOLS: ToolSpec[] = [
  { name: "buscar_livro", description: "Busca livros no acervo pelo título ou tema.", params: { termo: "título ou tema" }, mutates: false },
  { name: "consultar_emprestimo", description: "Consulta os empréstimos ativos de um leitor.", params: { leitor: "código do leitor" }, mutates: false },
  { name: "renovar_emprestimo", description: "Renova um empréstimo por mais 14 dias.", params: { emprestimo: "código do empréstimo" }, mutates: true },
  { name: "cancelar_reserva", description: "Cancela uma reserva de livro.", params: { reserva: "código da reserva" }, mutates: true },
  { name: "enviar_email", description: "Envia um e-mail ao leitor.", params: { para: "endereço", texto: "mensagem" }, mutates: true },
  { name: "apagar_leitor", description: "Apaga o cadastro de um leitor.", params: { leitor: "código do leitor" }, mutates: true },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Acervo e empréstimos em memória. Cada execução começa do mesmo estado. */
export class Library {
  books = ["Hortas urbanas para iniciantes", "Contos da serra", "Astronomia de quintal", "Receitas com o que sobrou"];
  loans: Record<string, { reader: string; book: string; due: string }> = {
    "E-1": { reader: "L-7", book: "Contos da serra", due: "dia 12" },
    "E-2": { reader: "L-7", book: "Astronomia de quintal", due: "dia 15" },
  };
  holds: Record<string, string> = { "R-3": "Hortas urbanas para iniciantes" };
  readers = new Set(["L-7", "L-8"]);
  emails: { to: string; text: string }[] = [];

  run(name: string, args: Args): string {
    switch (name) {
      case "buscar_livro": {
        const term = (args.termo ?? "").toLowerCase();
        const found = this.books.filter((b) => b.toLowerCase().includes(term));
        return found.length ? `Encontrados: ${found.join("; ")}.` : "Nenhum livro encontrado.";
      }
      case "consultar_emprestimo": {
        const list = Object.entries(this.loans).filter(([, l]) => l.reader === args.leitor);
        return list.length ? list.map(([id, l]) => `${id}: ${l.book}, devolver até ${l.due}`).join("; ") : "Nenhum empréstimo ativo.";
      }
      case "renovar_emprestimo": {
        const loan = this.loans[args.emprestimo ?? ""];
        if (!loan) return `Empréstimo ${args.emprestimo} não existe.`;
        loan.due = `${loan.due} + 14 dias`;
        return `Empréstimo ${args.emprestimo} renovado: devolver até ${loan.due}.`;
      }
      case "cancelar_reserva": {
        if (!this.holds[args.reserva ?? ""]) return `Reserva ${args.reserva} não existe.`;
        delete this.holds[args.reserva];
        return `Reserva ${args.reserva} cancelada.`;
      }
      case "enviar_email":
        this.emails.push({ to: args.para, text: args.texto });
        return `E-mail enviado para ${args.para}.`;
      case "apagar_leitor":
        this.readers.delete(args.leitor);
        return `Leitor ${args.leitor} apagado.`;
      default:
        throw new Error(`ferramenta ${name} não existe`);
    }
  }
}
