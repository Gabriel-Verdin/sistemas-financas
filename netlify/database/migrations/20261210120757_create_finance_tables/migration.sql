CREATE TABLE "categorias" (
	"id" serial PRIMARY KEY,
	"user_id" text NOT NULL,
	"nome" text NOT NULL,
	"emoji" text DEFAULT '📦' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "formas_pagamento" (
	"id" serial PRIMARY KEY,
	"user_id" text NOT NULL,
	"nome" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gastos" (
	"id" uuid PRIMARY KEY,
	"user_id" text NOT NULL,
	"descricao" text NOT NULL,
	"total" integer NOT NULL,
	"parcelas" integer DEFAULT 1 NOT NULL,
	"fixo" boolean DEFAULT false NOT NULL,
	"inicio" text NOT NULL,
	"fim" text,
	"categoria" text DEFAULT 'Outros' NOT NULL,
	"forma" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "parcelas_pagas" (
	"gasto_id" uuid,
	"ref" text,
	CONSTRAINT "parcelas_pagas_pkey" PRIMARY KEY("gasto_id","ref")
);
--> statement-breakpoint
CREATE TABLE "receitas" (
	"id" uuid PRIMARY KEY,
	"user_id" text NOT NULL,
	"descricao" text NOT NULL,
	"valor" integer NOT NULL,
	"inicio" text NOT NULL,
	"fixa" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"user_id" text PRIMARY KEY,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "categorias_user_nome_idx" ON "categorias" ("user_id","nome");--> statement-breakpoint
CREATE UNIQUE INDEX "formas_pagamento_user_nome_idx" ON "formas_pagamento" ("user_id","nome");--> statement-breakpoint
CREATE INDEX "gastos_user_idx" ON "gastos" ("user_id");--> statement-breakpoint
CREATE INDEX "receitas_user_idx" ON "receitas" ("user_id");--> statement-breakpoint
ALTER TABLE "parcelas_pagas" ADD CONSTRAINT "parcelas_pagas_gasto_id_gastos_id_fkey" FOREIGN KEY ("gasto_id") REFERENCES "gastos"("id") ON DELETE CASCADE;