import { pgTable, serial, text, timestamp, integer, boolean, uuid, primaryKey, uniqueIndex, index } from "drizzle-orm/pg-core";

// Uma linha por conta do Netlify Identity; marca quando as categorias e formas padrão já foram criadas.
export const usuarios = pgTable("usuarios", {
  userId: text("user_id").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const categorias = pgTable(
  "categorias",
  {
    id: serial().primaryKey(),
    userId: text("user_id").notNull(),
    nome: text().notNull(),
    emoji: text().notNull().default("📦"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("categorias_user_nome_idx").on(t.userId, t.nome)],
);

export const formasPagamento = pgTable(
  "formas_pagamento",
  {
    id: serial().primaryKey(),
    userId: text("user_id").notNull(),
    nome: text().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("formas_pagamento_user_nome_idx").on(t.userId, t.nome)],
);

export const gastos = pgTable(
  "gastos",
  {
    id: uuid().primaryKey(),
    userId: text("user_id").notNull(),
    descricao: text().notNull(),
    // valor em centavos: total da compra (parcelado) ou valor mensal (fixo)
    total: integer().notNull(),
    parcelas: integer().notNull().default(1),
    fixo: boolean().notNull().default(false),
    // meses no formato AAAA-MM
    inicio: text().notNull(),
    fim: text(),
    categoria: text().notNull().default("Outros"),
    forma: text().notNull().default(""),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("gastos_user_idx").on(t.userId)],
);

// Parcelas marcadas como pagas: "ref" é o número da parcela ("3") ou o mês de um gasto fixo ("2026-05").
export const parcelasPagas = pgTable(
  "parcelas_pagas",
  {
    gastoId: uuid("gasto_id")
      .notNull()
      .references(() => gastos.id, { onDelete: "cascade" }),
    ref: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.gastoId, t.ref] })],
);

export const receitas = pgTable(
  "receitas",
  {
    id: uuid().primaryKey(),
    userId: text("user_id").notNull(),
    descricao: text().notNull(),
    valor: integer().notNull(),
    inicio: text().notNull(),
    fixa: boolean().notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("receitas_user_idx").on(t.userId)],
);
