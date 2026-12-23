// Rascunho dos Termos de uso e da Política de privacidade. Descreve o que o sistema faz
// hoje; NÃO passou por revisão jurídica. Os trechos "[A preencher: ...]" dependem da
// Gumô Vibe Tech e do advogado. Serviço novo que receba dados entra em PRIVACY_SECTIONS.

const COMPANY =
  "[A preencher: razão social da empresa responsável], CNPJ [A preencher: CNPJ], com sede em [A preencher: endereço], operando como Gumô Vibe Tech.";
const CONTACT = "Fale com a gente pelo e-mail suporte@gumovibetech.com.br.";

export const TERMS_SECTIONS = [
  { title: "Quem oferece o serviço", body: [`O Gumô Flow é oferecido por ${COMPANY}`] },
  {
    title: "O que é o Gumô Flow",
    body: [
      "É um sistema online para empresas criarem orçamentos e pedidos, manterem catálogo, clientes e estoque e acompanharem recebimentos.",
      "O sistema não emite nota fiscal e não processa pagamentos. O Pix exibido nos orçamentos usa a chave cadastrada pela própria loja, e a confirmação do recebimento é feita manualmente por ela.",
    ],
  },
  {
    title: "Acesso e contas",
    body: [
      "O acesso é por convite. Cada pessoa deve usar o próprio login e manter a senha em segredo.",
      "O dono da empresa decide quem faz parte da equipe e responde pelos acessos que concede.",
    ],
  },
  {
    title: "Responsabilidades da loja",
    body: [
      "A loja responde pelos preços, produtos, prazos e informações que publica, pelas vendas que realiza e pelas obrigações fiscais e de consumo.",
      "A loja só deve cadastrar dados de clientes que tenha o direito de usar.",
    ],
  },
  {
    title: "Gumô IA",
    body: [
      "As respostas e imagens geradas por inteligência artificial podem conter erros. Confira antes de usar em uma venda ou decisão.",
    ],
  },
  {
    title: "Planos, pagamento e cancelamento",
    body: ["[A preencher: preço, forma de cobrança, reajuste, período de teste, cancelamento e reembolso]"],
  },
  {
    title: "Disponibilidade e limites",
    body: [
      "Trabalhamos para manter o serviço no ar, mas podem ocorrer interrupções para manutenção ou por falha de terceiros.",
      "[A preencher: limites de responsabilidade e nível de serviço definidos pelo jurídico]",
    ],
  },
  {
    title: "Encerramento",
    body: ["[A preencher: prazos de exportação e exclusão dos dados após o encerramento da conta]"],
  },
  { title: "Lei aplicável e contato", body: ["[A preencher: foro]", CONTACT] },
];

export const PRIVACY_SECTIONS = [
  {
    title: "Quem cuida dos dados",
    body: [
      `O responsável pelo serviço é ${COMPANY}`,
      "Para os dados de login e uso do sistema, a Gumô Vibe Tech decide como eles são tratados. Para os dados dos clientes de cada loja, quem decide é a loja, e a Gumô Vibe Tech os trata em nome dela. [A preencher: confirmação dos papéis de controlador e operador pelo jurídico]",
    ],
  },
  {
    title: "Dados que tratamos",
    body: [
      "Login: nome, e-mail e senha (guardada só como código irreversível), quando houver. No login com Google ou Microsoft, recebemos o e-mail confirmado por eles.",
      "Empresa: nome, CNPJ, WhatsApp, logo e chave Pix.",
      "Clientes da loja: nome, telefone, documento, endereço e histórico de orçamentos e pedidos, informados pela loja ou pelo próprio cliente ao pedir pela vitrine.",
      "Segurança: e-mail e endereço IP das tentativas de login e de recuperação de senha, para bloquear abusos.",
      "Orçamentos abertos por link: data e quantidade de aberturas, nome de quem aprovou e um código derivado do endereço IP, usado para evitar abusos. O IP em si não é guardado junto do orçamento.",
    ],
  },
  {
    title: "Para que usamos",
    body: [
      "Para autenticar pessoas, operar o sistema, avisar a loja sobre orçamentos, dar suporte e proteger as contas.",
      "[A preencher: bases legais da LGPD para cada finalidade]",
    ],
  },
  {
    title: "Serviços que recebem dados",
    body: [
      "Cloudflare: hospedagem do sistema e do banco de dados.",
      "Resend: envio dos e-mails de convite e de redefinição de senha, e de avisos técnicos de erro à equipe do Gumô Flow, com filtro que remove dados pessoais.",
      "Google e Microsoft: login, quando a pessoa escolhe entrar com essas contas.",
      "Google Gemini: quando a loja usa a Gumô IA, a pergunta e um resumo da operação são enviados para gerar a resposta. O resumo inclui nomes e telefones de clientes e dados de pedidos e produtos. Fotos de produtos são enviadas quando a loja pede a padronização.",
      "Google Places e serviços públicos de consulta de CNPJ: recebem os dados da empresa consultada.",
      "ntfy: quando a loja ativa os avisos no celular, recebe o número do orçamento e o link do painel.",
      "Alguns desses serviços podem processar dados fora do Brasil. [A preencher: salvaguardas de transferência internacional]",
    ],
  },
  {
    title: "Cookies",
    body: [
      "Usamos cookies necessários para manter o login, lembrar a empresa ativa e o tema. Não usamos cookies de publicidade.",
    ],
  },
  { title: "Por quanto tempo guardamos", body: ["[A preencher: prazos de guarda e de exclusão]"] },
  {
    title: "Direitos do titular",
    body: [
      "Pela LGPD, você pode pedir acesso, correção, portabilidade ou exclusão dos seus dados. Se você é cliente de uma loja, procure primeiro a loja.",
      `[A preencher: nome e contato do encarregado de dados] ${CONTACT}`,
    ],
  },
];
