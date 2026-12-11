
### Fase 0: Preparação

- [ X ] Criar a branch dev. O app atual na Vercel (branch main) continua no ar sem mudanças durante toda a migração.

- [ X ] Criar uma branch do banco no Neon. O backend Java em desenvolvimento aponta para essa cópia, e nunca para a produção.

- [ X ] Fazer backup da produção. Rode pg_dump antes de qualquer migração.

- [ X ] Preparar o ambiente. Instale o JDK 21, um IDE (IntelliJ IDEA ou Android Studio) e o Maven ou o Gradle.

### Fase 1: Backend em Spring Boot

- [ ] Criar o projeto. Gere no start.spring.io com as dependências Web, Data JPA, PostgreSQL, Validation, Security e Flyway.

- [ ] Mapear as tabelas existentes. Crie as entidades JPA (Gasto, Receita, Categoria, FormaPagamento, ParcelaPaga) para o schema que já existe. Use o Flyway com baseline para que ele não tente recriar as tabelas.

- [ ] Recriar os endpoints. Repita as mesmas rotas da API atual (/api/dados, /api/gastos, etc.) com as mesmas regras de validação. Assim o front atual funciona sem mudanças.

- [ ] Configurar a autenticação. Use Spring Security com login que devolve um token JWT. O JWT funciona tanto na web quanto no app Android, ao contrário do cookie atual.

- [ ] Fazer o deploy de dev. Suba no Render ou no Railway apontando para o banco de dev e teste com o front atual.

### Fase 2: Novo modelo de dados

- [ ] Criar a tabela transacoes. Ela guarda data e hora, valor, tipo, origem (manual/notificacao), texto bruto, status (pendente/confirmado) e um hash contra duplicatas.

- [ ] Criar a tabela regras. Ela define padrões do tipo "texto contém X, então categoria Y e forma Z".

- [ ] Criar o endpoint POST /api/transacoes/notificacao. Ele recebe o que o celular capturou e salva como pendente.

### Fase 3: App Android em Java

- [ ] Criar o projeto. No Android Studio, use a linguagem Java.

- [ ] Fazer as telas básicas. Crie login, resumo, lista de lançamentos e a "caixa de entrada" de pendentes, consumindo a API com Retrofit.

- [ ] Guardar o token com segurança. Use EncryptedSharedPreferences.

### Fase 4: Leitura de notificações

- [ ] Criar o serviço de leitura. Uma classe estende NotificationListenerService, é declarada no AndroidManifest.xml e vem acompanhada de uma tela que leva o usuário a liberar a permissão.

- [ ] Filtrar os apps de banco. Considere só os pacotes dos bancos (Nubank, Itaú, Inter…).

- [ ] Escrever os parsers. Crie um por banco, com regex que extrai valor, tipo, estabelecimento e data e hora.

- [ ] Guardar uma fila local. Use Room (SQLite) para manter os lançamentos quando o celular estiver sem internet, e um WorkManager para enviar à API depois.

### Fase 5: Categorização automática

- [ ] Aplicar as regras no backend. Ao receber uma transação, o backend aplica as regras.

- [ ] Aprender com as correções. Quando o usuário corrigir uma categoria, o sistema cria uma regra automaticamente.

### Fase 6: Web

- [ ] Adaptar o front. Escolha entre manter o HTML/JS atual (trocando o cookie pelo JWT) ou migrar para Thymeleaf ou Vaadin.

- [ ] Incluir a caixa de entrada na web. Adicione a tela de pendentes também na versão web.

### Fase 7: Virada para produção

- [ ] Subir o backend de produção. Aponte o backend Java para o banco de produção, depois de fazer o backup.

- [ ] Trocar a URL da API no front. Desative a API da Vercel só depois de validar que tudo funciona.

- [ ] Publicar o app. Distribua o APK para uso próprio ou publique na Play Store, que exige justificar o uso do listener de notificações e ter uma política de privacidade.