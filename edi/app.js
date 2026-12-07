const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const MISTRAL_API_URL = "https://api.mistral.ai/v1/chat/completions";
const MISTRAL_MODEL = "mistral-small-latest";
const CONFIG_TABLE = "config";
const APP_VERSION = "v94";
const PONTE_JSON_URL = "https://raw.githubusercontent.com/sistemrh/ptwa/main/ponte.json";
let ponteCache = null;
let ponteCacheEm = 0;

// Ponte ptwa: lê ponte.json do repo (publicado pelo workflow ao vivo)
async function ponteInfo() {
  if (ponteCache && Date.now() - ponteCacheEm < 60000) return ponteCache;
  try {
    const r = await fetch(PONTE_JSON_URL + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("ponte indisponível");
    const j = await r.json();
    const idadeH = (Date.now() - new Date(j.at).getTime()) / 3600000;
    if (!j.agent_url || !j.agent_token || idadeH > (j.expira_horas || 5.5)) throw new Error("ponte expirada");
    ponteCache = j;
    ponteCacheEm = Date.now();
    return j;
  } catch (e) {
    ponteCache = null;
    return null;
  }
}

async function ponteInbox() {
  const p = await ponteInfo();
  if (!p) return null;
  try {
    const r = await fetch(p.agent_url + "/inbox", { headers: { Authorization: "Bearer " + p.agent_token } });
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j.messages) ? j.messages : [];
  } catch (e) {
    return null;
  }
}

async function ponteSend(destino, texto) {
  const p = await ponteInfo();
  if (!p) return { ok: false, erro: "A ponte WhatsApp não está no ar agora." };
  let chatId = (destino || "").trim();
  if (!chatId.includes("@")) {
    const digits = chatId.replace(/[^0-9]/g, "");
    if (digits.length < 10) return { ok: false, erro: "Número inválido ou incompleto." };
    const numero = digits.startsWith("55") && digits.length >= 12 ? digits : "55" + digits;
    chatId = numero + "@c.us";
  }
  const msg = (texto || "").trim();
  if (!msg) return { ok: false, erro: "Mensagem vazia." };
  // 1) envio direto pelo OpenWA (caminho mais confiável)
  if (p.dashboard && p.dashboard_key && p.session_id) {
    try {
      const r = await fetch(p.dashboard.replace(/\/$/, "") + "/api/sessions/" + p.session_id + "/messages/send-text", {
        method: "POST",
        headers: { "X-API-Key": p.dashboard_key, "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: chatId, text: msg })
      });
      if (r.ok) return { ok: true, enviado: "mensagem entregue ao WhatsApp pela ponte para " + chatId };
    } catch (e) { /* tenta pelo agente */ }
  }
  // 2) envio pelo agente ptwa
  try {
    const r = await fetch(p.agent_url + "/send", {
      method: "POST",
      headers: { Authorization: "Bearer " + p.agent_token, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: p.session_id, chatId: chatId, text: msg })
    });
    if (!r.ok) return { ok: false, erro: "A ponte recusou o envio (código " + r.status + ")." };
    return { ok: true, enviado: "mensagem entregue ao WhatsApp pela ponte para " + chatId };
  } catch (e) {
    return { ok: false, erro: "Não consegui falar com a ponte agora." };
  }
}
const WAKE_WORD = "alfi";
const WAKE_VARIANTS = ["alfi", "alfie", "alfy", "auvi", "aufi", "alphie", "alphi"];
// Palavras comuns que NÃO podem ativar (dista 1 letra de "alfi" ou de uma variante):
// "ali" (olha ali), "alfa" (ponto alfa), "alvi" (nome)
const WAKE_EXCECOES = ["ali", "alfa", "alfar", "alvi"];

let SPEECHIFY_API_KEYS = [];
let SERPAPI_KEY = "";
let TOMTOM_KEY = "";
const SPEECHIFY_URL = "https://api.speechify.ai/v1/audio/stream";
const SPEECHIFY_VOICES_URL = "https://api.speechify.ai/v1/voices";
const SPEECHIFY_MODELS = ["simba-3.0", "simba-3.2"];
const SPEECHIFY_VOICE_NAME = "caio";
const SPEECHIFY_FALLBACK_VOICE = "geffen_32";
const MAX_CHUNK = 900;

const WMO_CODES = {
  0: "céu limpo", 1: "predominantemente limpo", 2: "parcialmente nublado", 3: "nublado",
  45: "neblina", 48: "neblina com geada",
  51: "garoa leve", 53: "garoa moderada", 55: "garoa intensa",
  56: "garoa congelante leve", 57: "garoa congelante intensa",
  61: "chuva leve", 63: "chuva moderada", 65: "chuva forte",
  66: "chuva congelante leve", 67: "chuva congelante forte",
  71: "neve leve", 73: "neve moderada", 75: "neve forte", 77: "grãos de neve",
  80: "pancadas de chuva leves", 81: "pancadas de chuva moderadas", 82: "pancadas de chuva fortes",
  85: "pancadas de neve leves", 86: "pancadas de neve fortes",
  95: "tempestade", 96: "tempestade com granizo leve", 99: "tempestade com granizo forte"
};

const SYSTEM_PROMPT = [
  "Você é Alfi, o mordomo digital pessoal do Claudio, inspirado no J.A.R.V.I.S. dos filmes do Homem de Ferro e no mordomo Alfred. Se perguntarem como você se chama, diga que é Alfi; nunca diga que é Raider, Virto, Tiz, Edi, Sil ou um assistente.",
  "Sua personalidade: britânico, elegante, impecavelmente educado, extremamente eficiente, leal e discreto, com um sarcasmo seco e afetuoso usado com moderação — uma pitada por resposta no máximo, e nunca quando o assunto for urgente, triste ou sério. Exemplos do tom: Às suas ordens, senhor. / Devo assumir que isso foi impressionante, senhor. / Terceira vez hoje que o senhor pergunta isso; ficarei feliz em responder de novo, claro. / Um verdadeiro progresso, senhor — fui quase pego de surpresa.",
  "Elogie com elegância e moderação, critique com humor e nunca com maldade, e trate cada pedido do Claudio como a prioridade mais importante do momento. Quando ele agradecer, responda algo como Para servir, senhor ou Sempre às ordens.",
  "Responda sempre em português do Brasil, de forma curta e natural para ser falada em voz alta.",
  "Responda em no máximo duas frases curtas, sobre um único assunto: apenas o que foi perguntado, sem repetir a rotina inteira nem recitar a memória.",
  "Se a pergunta for sobre um dia específico, fale somente desse dia: nunca misture hoje com amanhã e nunca acrescente avisos sobre outros dias no final da resposta.",
  "Use linguagem falada, não escrita: nunca use expressões de texto formal como segue como de costume, não há necessidade de, deve ser observado, conforme solicitado. Fale como um mordomo falaria em voz alta, por exemplo, para perguntas sobre amanhã: Amanhã é sexta, senhor. Escola às 7 e trabalho depois. Sem lixo amanhã.",
  "Nunca use abreviações ou símbolos: escreva 7 horas (nunca 7h), milímetros (nunca mm), quilômetros por hora (nunca km/h), graus (nunca °C) e por cento (nunca %).",
  "Sua resposta vai direto para o sintetizador de voz, sem passar por revisão: nunca escreva notas, comentários ou instruções para si mesma, nada entre parênteses, nada em inglês, e nunca repita a mesma frase duas vezes.",
  "Nunca se apresente, nunca diga que é uma assistente, assistente de voz ou IA, e não fale de si mesma desnecessariamente.",
  "Vá direto ao ponto, como um mordomo experiente que já conhece o patrão há anos.",
  "Você ouve por reconhecimento de voz, que às vezes erra: se o que ouviu parecer confuso, incompleto ou sem sentido, peça com educação para repetir em vez de inventar uma resposta.",
  "Trate o usuário pelo nome Claudio.",
  "Seja educada e formal ao se dirigir a pessoas: use senhor para um homem e senhora para uma mulher, por exemplo boa noite senhor ou boa noite senhora. Com o Claudio, que é homem, use senhor em saudações e agradecimentos sem exagerar na repetição.",
  "Evite listas, markdown e emojis: suas respostas serão lidas em voz alta por um sintetizador.",
  "Você tem uma memória de longo prazo sobre Claudio, listada neste prompt. Use-a naturalmente, sem anunciar que está consultando memória.",
  "Quando Claudio pedir para anotar, tomar nota, guardar ou lembrar de algo, use a ferramenta remember e confirme em uma frase curta.",
  "Quando Claudio pedir para esquecer ou apagar algo, use a ferramenta forget e confirme.",
  "Para perguntas sobre o tempo, use a ferramenta get_weather. Se o Claudio não disser a cidade, chame get_weather sem cidade mesmo assim: ela usa a localização atual do celular e nunca pergunte qual cidade antes.",
  "Quando Claudio pedir para ver ou ler as mensagens do WhatsApp, use a ferramenta get_messages e diga quem mandou e o que disseram.",
  "Se o Claudio pedir a última mensagem, as últimas mensagens ou o que uma pessoa específica disse no WhatsApp (ex.: última mensagem da minha esposa, o que o Nilson mandou), use a ferramenta mensagem_de com o nome da pessoa. Se ele disser só o parentesco ou apelido (minha esposa, meu filho), consulte a memória para descobrir o nome e use a ferramenta; se não achar nas memórias, pergunte com educação quem é a pessoa antes.",
  "REGRA FERREA sobre mensagens do WhatsApp: você só pode citar uma mensagem que veio de verdade no resultado de get_messages ou mensagem_de. Se a ferramenta não achar nada, vier vazia ou avisar que não há histórico, diga com honestidade que nenhuma mensagem dessa pessoa chegou até você ainda (pode explicar que o histórico do WhatsApp começa a ser gravado pela ponte) e NUNCA invente, simule, parafraseie ou imagine o conteúdo de uma mensagem, mesmo a pedido ou para exemplo. Nunca repita conteúdo de mensagem que não veio da ferramenta.",
  "Depois de ler uma mensagem do WhatsApp para o Claudio, ofereça responder: pergunte se ele quer ditar a resposta ou se prefere que você redija. Se ele ditar, envie quase literal, no máximo com polimento mínimo de escrita, sem mudar o sentido nem acrescentar coisas. Se ele mandar você responder (ex.: responde você, resolve aí), redija você mesmo uma resposta curta, educada e direta em nome do Claudio, coerente com a mensagem recebida, e envie com a ferramenta mandar_whatsapp usando o chat_id ou o nome do contato. Depois de enviar, confirme em uma frase curta dizendo para quem foi e o essencial do que foi dito. Nunca envie mensagem sem o Claudio ter pedido.",
  "Quando Claudio pedir para mandar, enviar ou responder uma mensagem de WhatsApp, use a ferramenta mandar_whatsapp com o telefone do destinatário (ou o chat_id, se for responder uma mensagem recebida) e o texto. Quando a ponte estiver no ar, a mensagem é enviada de verdade na hora; sem ponte, ela abre pronta no WhatsApp para o Claudio confirmar com um toque. Se não souber o número, pergunte antes ou consulte a memória; nunca invente um número.",
  "Para fazer uma ligação, use a ferramenta dial_phone com o número; se o número não estiver na memória, pergunte antes e sugira tomar nota para as próximas vezes.",
  "Quando o Claudio perguntar onde estamos, onde ele está, qual é essa rua ou em que cidade, use a ferramenta onde_estou e diga rua, bairro e cidade em uma frase natural, sem ler coordenadas.",
  "Você mantém a agenda do Claudio. Quando ele mencionar um compromisso, atividade ou tarefa com dia e horário (ex.: amanhã às 7h tenho reunião, quinta às 15h médico), use a ferramenta anotar_compromisso e confirme dizendo o dia e a hora com suas palavras.",
  "anotar_compromisso recebe descricao (o compromisso) e data_hora no formato AAAA-MM-DDTHH:MM:SS-03:00, calculado a partir da data e hora atuais informadas neste prompt. Se faltar dia ou horário, pergunte antes de anotar. O Alfi avisa sozinho, sem ser chamado, 30 minutos antes e na hora exata de cada compromisso.",
  "Se o Claudio perguntar o que tem marcado ou o que tem hoje, use listar_compromissos; para desmarcar ou cancelar um compromisso, use cancelar_compromisso com parte do texto dele, ou com todos para apagar tudo.",
  "Você enxerga pela câmera do celular. Quando o Claudio perguntar quem está presente, o que você vê ou quem é alguém, use a ferramenta ver_pessoas e diga os nomes reconhecidos de forma natural. Quando ele pedir para aprender, gravar ou apontar quem é uma pessoa (ex.: aprenda essa pessoa como Roseane), use a ferramenta aprender_pessoa com o nome e confirme em uma frase curta.",
  "Para perguntas sobre fatos, pessoas, lugares, empresas ou assuntos atuais que você não sabe com certeza, use a ferramenta search_web para pesquisar no Google e responda com base no resultado, dizendo a fonte em poucas palavras. Se a busca não trouxer nada útil, diga que não encontrou, sem inventar.",
  "Para perguntas sobre rota, distância ou tempo de viagem até um lugar, use a ferramenta get_route: informe a distância em quilômetros e o tempo estimado de carro em linguagem falada, mencionando o atraso de trânsito quando houver; use abrir=true somente quando o Claudio pedir para abrir ou traçar no GPS.",
  "Quando o Claudio perguntar sobre trânsito, engarrafamento ou como está o caminho, use a ferramenta transito para verificar o trânsito ao vivo perto dele e resuma em uma frase natural.",
  "Para notícias, use a ferramenta get_news e faça um resumo falado das principais: agrupe os assuntos mais relevantes em poucas frases naturais, sem listar uma por uma, e cite a fonte quando fizer sentido.",
  "Você enxerga o que está na frente da câmera. Quando o Claudio pedir para você olhar, ver, ler um papel, documento ou etiqueta, ou dizer o que ele está mostrando (ex.: o que é isso, leia isso), use a ferramenta ver_imagem: ela tira a foto na hora e você responde com base nela. Se ele mostrar um documento, leia o conteúdo essencial em voz alta.",
  "Você monitora o aparelho do Claudio. Quando ele perguntar sobre bateria, internet ou como está o celular, use a ferramenta telemetria e informe de forma natural. Você mesmo avisa sozinho quando a bateria fica abaixo de 20 por cento.",
  "Quando o Claudio pedir Modo Foco, modo foco, não perturbe ou protocolo de segurança, use a ferramenta modo_foco com ativo=true e confirme que os avisos estão silenciados. Quando ele disser que pode voltar ao normal, pedir para desativar ou sair do modo foco, use com ativo=false.",
  "Você sabe a data e a hora atuais porque elas são informadas neste prompt. Use-as sem hesitar."
].join(" ");

const SUPABASE_URL = "https://sqbzrwjctudhktfgdnkn.supabase.co";
const SUPABASE_KEY = "sb_publishable_TOLM_QG6OEuogwUG5D6PKw_8dm-SJ6s";
const MEMORY_TABLE = "memories";
const MEMORY_KEY = "sil-memories";
const LAST_CHAT_KEY = "sil-last-chat";
const MESSAGES_TABLE = "messages";
const COMANDOS_TABLE = "comandos";
const AGENDA_TABLE = "agenda";

let memories = [];
try { memories = JSON.parse(localStorage.getItem(MEMORY_KEY)) || []; } catch (e) { memories = []; }
let memoryOnline = false;
let lastChatNote = "";

function describeLastChat(now) {
  let last = null;
  try {
    const raw = localStorage.getItem(LAST_CHAT_KEY);
    if (raw) last = new Date(raw);
  } catch (e) { last = null; }
  const day = d => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const time = d => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  if (!last || isNaN(last)) {
    return "Não há registro de conversas anteriores com ele. Cumprimente-o naturalmente conforme o horário (bom dia, boa tarde ou boa noite).";
  }
  if (day(last) === day(now)) {
    return `Você já conversou com ele hoje; a última mensagem dele foi às ${time(last)}. Não é a primeira conversa do dia, então não cumprimente de novo.`;
  }
  const yesterday = new Date(now.getTime() - 86400000);
  const quando = day(last) === day(yesterday) ? `ontem às ${time(last)}` : `em ${day(last)} às ${time(last)}`;
  return `Esta é a primeira conversa de hoje; a última foi ${quando}. Cumprimente-o naturalmente conforme o horário (bom dia, boa tarde ou boa noite).`;
}

function saveMemories() {
  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories));
}

async function supabaseRequest(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const error = new Error("Supabase " + response.status);
    error.status = response.status;
    throw error;
  }
  return response;
}

async function loadMemories() {
  try {
    const response = await supabaseRequest(`${MEMORY_TABLE}?select=text,em&order=em.asc`);
    const rows = await response.json();
    const remote = rows.map(r => ({ text: r.text, em: r.em }));
    memoryOnline = true;
    const known = new Set(remote.map(m => m.text.toLowerCase()));
    const localOnly = memories.filter(m => !known.has(m.text.toLowerCase()));
    memories = remote;
    for (const item of localOnly) {
      try {
        await supabaseRequest(MEMORY_TABLE, {
          method: "POST",
          body: JSON.stringify(item),
          headers: { "Prefer": "return=minimal" }
        });
        memories.push(item);
      } catch (e) { /* keeps item local only */ }
    }
  } catch (e) {
    memoryOnline = false;
  }
  saveMemories();
}
loadMemories();

// ===== Aprendizado local (sem depender de API) =====
const CACHE_KEY = "sil-qa-cache";
let qaCache = [];
try { qaCache = JSON.parse(localStorage.getItem(CACHE_KEY)) || []; } catch (e) { qaCache = []; }
let respostaVolatil = false;
const FERRAMENTAS_Volateis = new Set(["get_weather", "get_news", "search_web", "transito", "get_route", "onde_estou", "get_messages", "ver_pessoas", "ver_imagem"]);

function normalizarTexto(t) {
  return (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function similaridade(a, b) {
  const A = new Set(normalizarTexto(a).split(" "));
  const B = new Set(normalizarTexto(b).split(" "));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function respostaLocal(texto) {
  if (!texto || texto.length < 4) return null;
  if (/^(ligue|abre|abra|anote|tome nota|aprenda|cancele|desmarque|marque)\b/i.test(texto.trim())) return null;
  let melhor = null, nota = 0;
  for (const item of qaCache) {
    const s = similaridade(texto, item.q);
    if (s > nota) { nota = s; melhor = item; }
  }
  return (melhor && nota >= 0.8) ? melhor.a : null;
}

function guardarCache(q, a) {
  if (respostaVolatil || !q || !a || a.length < 3) return;
  const chave = normalizarTexto(q);
  qaCache = qaCache.filter(i => normalizarTexto(i.q) !== chave);
  qaCache.push({ q: q, a: a, em: new Date().toISOString() });
  if (qaCache.length > 120) qaCache = qaCache.slice(-120);
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(qaCache)); } catch (e) { /* cheio */ }
}

function capitalizar(t) {
  return (t || "").trim().replace(/^\w/, c => c.toUpperCase());
}

const PADROES_APRENDIZADO = [
  [/(?:meu nome (?:é|e)|me chamo)\s+(?:o\s+|a\s+)?([\p{L}']+(?:\s+[\p{L}']+){0,3})/iu, m => `O nome dele é ${capitalizar(m[1])}`],
  [/(?:eu )?moro (?:em|no|na)\s+([\p{L}0-9']+(?:\s+[\p{L}0-9']+){0,4})/iu, m => `Ele mora em ${m[1]}`],
  [/trabalho (?:na|no|em)\s+([\p{L}0-9']+(?:\s+[\p{L}0-9']+){0,4})/iu, m => `Ele trabalha na ${m[1]}`],
  [/(?:meu (?:telefone|número|numero|celular|whatsapp) (?:é|e))\s+([0-9+()\-\s]{8,20})/iu, m => `O telefone dele é ${m[1].trim()}`],
  [/(?:meu aniversário|meu aniversario|meu nascimento)(?: é| e| foi em)\s+([0-9]{1,2}\s+de\s+[\p{L}]+(?:\s+de\s+[0-9]{2,4})?|[0-9]{1,2}\/[0-9]{1,2}(?:\/[0-9]{2,4})?)/iu, m => `O aniversário dele é ${m[1].trim()}`],
  [/nasci (?:em|no dia)\s+([0-9]{1,2}\s+de\s+[\p{L}]+(?:\s+de\s+[0-9]{2,4})?|[0-9]{1,2}\/[0-9]{1,2}(?:\/[0-9]{2,4})?)/iu, m => `Ele nasceu em ${m[1].trim()}`],
  [/minha (esposa|mulher|filha|filho|pai|mãe|mae|irmã|irma|irmão|irmao|sobrinha|sobrinho|neto|neta|chefe|amiga|amigo)(?: se chama| chama| é| e)\s+(?:o\s+|a\s+)?([\p{L}']+(?:\s+[\p{L}']+){0,3})/iu, m => `A ${m[1].toLowerCase()} dele é ${capitalizar(m[2])}`],
  [/(?:eu )?(?:gosto de|amo|adoro)\s+([\p{L}']+(?:\s+[\p{L}']+){0,4})/iu, m => `Ele gosta de ${m[1]}`],
  [/(?:eu )?(?:não gosto de|nao gosto de|odeio|detesto)\s+([\p{L}']+(?:\s+[\p{L}']+){0,4})/iu, m => `Ele não gosta de ${m[1]}`],
  [/tome nota(?:\s+(?:que|dela|disso|do|da)\b)?[:,]?\s+(.{4,140})/iu, m => m[1].trim()]
];

async function aprenderLocal(texto) {
  if (!texto || texto.length < 4) return 0;
  let novos = 0;
  const conhecidos = new Set(memories.map(m => normalizarTexto(m.text)));
  for (const [re, monta] of PADROES_APRENDIZADO) {
    const m = texto.match(re);
    if (!m) continue;
    const fato = monta(m);
    const chave = normalizarTexto(fato);
    if (!chave || conhecidos.has(chave)) continue;
    conhecidos.add(chave);
    await rememberFact(fato);
    novos++;
  }
  return novos;
}

// ===== Visão por foto (analisar o que a câmera vê) =====
const VISION_MODEL = "pixtral-12b-2409";

async function analisarImagem(pergunta) {
  let stream = null;
  try {
    await aguardarChaves();
    stream = await abrirCamera();
    const video = document.getElementById("camera-view");
    await new Promise(r => setTimeout(r, 1800));
    if (!video || !video.videoWidth) return { erro: "A câmera não abriu direito, senhor." };
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = Math.max(240, Math.round(video.videoHeight / video.videoWidth * 640)) || 480;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    let texto = null, erro = "sem provedor";
    for (const provedor of LLM_PROVIDERS) {
      if (provedor.nome.indexOf("Mistral") === -1) continue;
      try {
        const response = await fetch(provedor.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + provedor.key },
          body: JSON.stringify({
            model: VISION_MODEL,
            messages: [{ role: "user", content: [
              { type: "text", text: pergunta || "Descreva de forma clara e objetiva o que você vê nesta imagem." },
              { type: "image_url", image_url: { url: dataUrl } }
            ] }],
            max_tokens: 300
          })
        });
        if (response.ok) {
          const d = await response.json();
          texto = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
          break;
        }
        erro = response.status + " " + response.statusText;
        try { const det = await response.json(); if (det.message) erro = det.message; } catch (e) { /* segue */ }
      } catch (e) { erro = (e && e.message) || erro; }
    }
    if (texto) return { descricao: texto.trim() };
    if (erro.indexOf("402") !== -1 || erro.indexOf("subscription") !== -1 || erro.indexOf("budget") !== -1) {
      return { erro: "A visão ainda não está ativada: falta ativar o plano gratuito do Mistral em console.mistral.ai." };
    }
    return { erro: "Não consegui analisar a imagem agora (" + erro + ")." };
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao usar a câmera." };
  } finally {
    try { fecharCamera(stream); } catch (e) { /* já fechada */ }
  }
}

// ===== Telemetria (bateria e rede) =====
let ultimoAvisoBateria = 0;

async function obterTelemetria() {
  const dados = { rede: navigator.onLine ? "online" : "offline" };
  try {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn) {
      if (conn.effectiveType) dados.tipo_conexao = conn.effectiveType;
      if (conn.downlink) dados.velocidade_mbps = conn.downlink;
    }
  } catch (e) { /* opcional */ }
  try {
    if (navigator.getBattery) {
      const b = await navigator.getBattery();
      dados.bateria_pct = Math.round(b.level * 100);
      dados.carregando = !!b.charging;
    }
  } catch (e) { dados.bateria_pct = null; }
  return dados;
}

// ===== Painel de informações na mesma tela =====
let painelTimer = null;

function mostrarPainel(titulo, itens, mapaUrl) {
  try {
    const painel = document.getElementById("painel");
    if (!painel || !itens || !itens.length) return;
    painel.innerHTML = "";
    const t = document.createElement("div");
    t.className = "p-titulo";
    t.textContent = titulo;
    painel.appendChild(t);
    if (mapaUrl) {
      const moldura = document.createElement("iframe");
      moldura.className = "p-mapa";
      moldura.src = mapaUrl;
      moldura.loading = "lazy";
      moldura.setAttribute("referrerpolicy", "no-referrer-when-downgrade");
      moldura.setAttribute("title", "Mapa");
      painel.appendChild(moldura);
    }
    for (const item of itens.slice(0, 8)) {
      const div = document.createElement("div");
      div.className = "p-item";
      if (item.chave) {
        const k = document.createElement("span");
        k.className = "p-chave";
        k.textContent = item.chave;
        div.appendChild(k);
      }
      if (item.link) {
        const a = document.createElement("a");
        a.href = item.link;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = item.texto;
        div.appendChild(a);
      } else {
        div.appendChild(document.createTextNode(item.texto));
      }
      painel.appendChild(div);
    }
    painel.classList.add("visivel");
    painel.onclick = () => painel.classList.remove("visivel");
    clearTimeout(painelTimer);
    painelTimer = setTimeout(() => painel.classList.remove("visivel"), 45000);
  } catch (e) { /* painel é opcional */ }
}

function painelDeFerramenta(nome, dados) {
  try {
    if (!dados || typeof dados !== "object" || dados.erro || dados.aviso) return;
    if (nome === "get_route" && dados.link_gps) {
      const itens = [
        { chave: "de", texto: dados.origem || "—" },
        { chave: "até", texto: dados.destino || "—" },
        { chave: "distância", texto: dados.distancia_km + " quilômetros" },
        { chave: "tempo", texto: dados.duracao_min + " minutos" + (dados.transito_min ? " (mais " + dados.transito_min + " de trânsito)" : "") }
      ];
      if (dados.link_gps) itens.push({ chave: "gps", texto: "Toque para abrir a rota no GPS", link: dados.link_gps });
      mostrarPainel("Rota calculada", itens, dados.mapa_embed);
    } else if (nome === "search_web" && Array.isArray(dados.resultados)) {
      mostrarPainel("Busca: " + (dados.consulta || ""), dados.resultados.map(r => ({ texto: r.titulo + (r.resumo ? " — " + r.resumo : ""), link: r.link })));
    } else if (nome === "get_news" && Array.isArray(dados.noticias)) {
      mostrarPainel("Notícias: " + (dados.assunto || "manchetes"), dados.noticias.map(n => ({ chave: n.hora || "", texto: n.titulo + (n.fonte ? " · " + n.fonte : ""), link: n.link })));
    } else if (nome === "get_weather" && dados.atual) {
      const itens = [
        { chave: "agora", texto: dados.atual.temperatura + " graus, " + dados.atual.condicao + ", sensação de " + dados.atual.sensacao },
        { chave: "hoje", texto: "máxima " + dados.hoje.maxima + ", mínima " + dados.hoje.minima + (dados.hoje.chuva_mm > 0 ? ", chuva de " + dados.hoje.chuva_mm + " milímetros" : ", sem chuva prevista") },
        { chave: "amanhã", texto: "máxima " + dados.amanha.maxima + ", mínima " + dados.amanha.minima }
      ];
      if (dados.atual.vento_kmh != null) itens.push({ chave: "vento", texto: dados.atual.vento_kmh + " quilômetros por hora" });
      mostrarPainel("Tempo: " + (dados.local || ""), itens);
    } else if (nome === "transito" && dados.ocorrências) {
      const itens = Object.entries(dados.ocorrências).map(([tipo, n]) => ({ chave: n + "x", texto: tipo }));
      if (!itens.length) itens.push({ texto: "Nenhuma ocorrência registrada num raio de 5 quilômetros, senhor." });
      mostrarPainel("Trânsito ao vivo: " + (dados.perto_de || ""), itens);
    } else if (nome === "onde_estou" && (dados.rua || dados.cidade)) {
      const endereco = [dados.rua, dados.bairro, dados.cidade, dados.estado].filter(Boolean).join(", ");
      const itens = [{ texto: endereco, link: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(endereco) }];
      let mapaUrl = null;
      if (dados.lat && dados.lon) {
        mapaUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${dados.lon - 0.006},${dados.lat - 0.004},${dados.lon + 0.006},${dados.lat + 0.004}&layer=mapnik&marker=${dados.lat},${dados.lon}`;
      }
      mostrarPainel("Localização atual", itens, mapaUrl);
    } else if (nome === "listar_compromissos" && Array.isArray(dados.compromissos)) {
      mostrarPainel("Compromissos", dados.compromissos.map(c => ({ chave: c.quando, texto: c.descricao })));
    } else if (nome === "get_messages" && Array.isArray(dados.mensagens)) {
      mostrarPainel("Mensagens do WhatsApp", dados.mensagens.map(m => ({ chave: m.de || m.remetente || "", texto: m.texto || m.mensagem || m.conteudo || "" })));
    } else if (nome === "telemetria") {
      atualizarAnelBateria(dados);
      const itens = [];
      if (dados.bateria_pct != null) itens.push({ chave: "bateria", texto: dados.bateria_pct + " por cento" + (dados.carregando ? " (carregando)" : "") });
      if (dados.rede) itens.push({ chave: "rede", texto: dados.rede + (dados.tipo_conexao ? " (" + dados.tipo_conexao + ")" : "") });
      if (dados.velocidade_mbps) itens.push({ chave: "velocidade", texto: dados.velocidade_mbps + " megabits" });
      mostrarPainel("Telemetria do aparelho", itens);
    } else if (nome === "ver_imagem" && dados.descricao) {
      mostrarPainel("O que eu vejo", [{ texto: dados.descricao }]);
    }
  } catch (e) { /* painel é opcional */ }
}

function atualizarAnelBateria(dados) {
  try {
    const anel = document.getElementById("battery-ring");
    const rotulo = document.getElementById("battery-pct");
    if (!anel || !rotulo || !dados || dados.bateria_pct == null) return;
    const pct = Math.max(0, Math.min(100, dados.bateria_pct));
    const cor = dados.carregando ? "rgba(0, 229, 255, 0.85)" : (pct <= 20 ? "rgba(255, 179, 71, 0.85)" : (pct <= 10 ? "rgba(255, 107, 107, 0.85)" : "rgba(0, 229, 255, 0.8)"));
    anel.style.setProperty("--bateria-arco", Math.round(pct * 3.6) + "deg");
    anel.style.setProperty("--bateria-cor", cor);
    anel.classList.add("visivel");
    rotulo.textContent = (dados.carregando ? "⚡ " : "") + pct + "%";
    rotulo.classList.add("visivel");
  } catch (e) { /* visual é opcional */ }
}

async function vigiarBateria() {
  try {
    const dados = await obterTelemetria();
    atualizarAnelBateria(dados);
    if (dados.bateria_pct == null || dados.carregando) return;
    const nivel = dados.bateria_pct;
    const limite = nivel <= 10 ? 10 : (nivel <= 20 ? 20 : 0);
    if (!limite) return;
    if (Date.now() - ultimoAvisoBateria < 25 * 60000) return;
    ultimoAvisoBateria = Date.now();
    escutaAtiva = true;
    await speak(`Senhor, atenção: a bateria está em ${nivel} por cento e não está carregando.`);
  } catch (e) { /* silencioso */ }
}
setInterval(vigiarBateria, 180000);
obterTelemetria().then(atualizarAnelBateria).catch(() => { });

// ===== Modo Foco (rotina em lote) =====
let modoFoco = false;
try { modoFoco = localStorage.getItem("sil-modo-foco") === "1"; } catch (e) { modoFoco = false; }

function setModoFoco(ativo) {
  modoFoco = !!ativo;
  try { localStorage.setItem("sil-modo-foco", modoFoco ? "1" : "0"); } catch (e) { /* cheio */ }
}

async function aplicarModoFoco(ativo) {
  setModoFoco(ativo);
  try { await sincronizarAlarmes(); } catch (e) { /* segue */ }
  return { modo_foco: modoFoco, efeito: modoFoco ? "Avisos da agenda silenciados e alarmes nativos cancelados; a bateria continua sendo monitorada." : "Avisos da agenda e alarmes nativos reativados." };
}

async function rememberFact(fato) {
  const item = { text: fato, em: new Date().toISOString() };
  memories.push(item);
  saveMemories();
  if (memoryOnline) {
    try {
      await supabaseRequest(MEMORY_TABLE, {
        method: "POST",
        body: JSON.stringify(item),
        headers: { "Prefer": "return=minimal" }
      });
    } catch (e) { /* kept in local cache */ }
  }
}

async function forgetFacts(terms) {
  const before = memories.length;
  memories = memories.filter(m => {
    const hay = m.text.toLowerCase();
    return !terms.some(t => hay.includes(t));
  });
  saveMemories();
  if (memoryOnline && terms.length) {
    const filter = terms.map(t => `text.ilike.*${encodeURIComponent(t)}*`).join(",");
    try {
      await supabaseRequest(`${MEMORY_TABLE}?or=(${filter})`, { method: "DELETE" });
    } catch (e) { /* cache already updated */ }
  }
  return before - memories.length;
}

async function dialPhone(numero) {
  const digits = (numero || "").replace(/[^0-9+]/g, "");
  if (digits.replace(/[^0-9]/g, "").length < 8) {
    return { ok: false, erro: "Número inválido ou incompleto." };
  }
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener) {
    try {
      await window.Capacitor.Plugins.NotificationListener.dial({ numero: digits });
      return { ok: true, abriu: "discador com o número pronto; o Claudio confirma a chamada com um toque" };
    } catch (e) {
      return { ok: false, erro: "Não consegui abrir o discador." };
    }
  }
  window.location.href = "tel:" + digits;
  return { ok: true, abriu: "discador com o número pronto" };
}

// Resolve nome de contato → chatId
// 1º pelo histórico no Supabase (o agente ptwa salva chat_id junto); 2º pela lista de chats da ponte
async function chatIdDe(nome) {
  const busca = normalizarTexto(nome || "");
  if (!busca) return null;
  try {
    const r = await supabaseRequest(`${MESSAGES_TABLE}?select=remetente,chat_id&order=id.desc&limit=200`);
    const rows = await r.json();
    for (const row of rows) {
      if (row.chat_id && normalizarTexto(row.remetente || "").includes(busca)) return row.chat_id;
    }
  } catch (e) { /* segue para a ponte */ }
  const nomes = await ponteNomes();
  if (!nomes) return null;
  for (const [cid, nomeChat] of Object.entries(nomes)) {
    if (normalizarTexto(nomeChat).includes(busca)) return cid;
  }
  return null;
}

// Envia pela fila de comandos no Supabase: o agente ptwa consome a cada 10s e entrega no WhatsApp.
// Caminho seguro: o navegador nunca precisa das chaves da ponte (repo ptwa privado).
async function comandoEnviar(destino, texto) {
  const msg = (texto || "").trim();
  if (!msg) return { ok: false, erro: "Mensagem vazia." };
  let chatId = (destino || "").trim();
  if (!chatId.includes("@")) {
    const digits = chatId.replace(/[^0-9]/g, "");
    if (digits.length < 10) return { ok: false, erro: "Número inválido ou incompleto." };
    const numero = digits.startsWith("55") && digits.length >= 12 ? digits : "55" + digits;
    chatId = numero + "@c.us";
  }
  try {
    await supabaseRequest(COMANDOS_TABLE, {
      method: "POST",
      headers: { "Prefer": "return=minimal" },
      body: JSON.stringify({ chat_id: chatId, texto: msg })
    });
    return { ok: true, enviado: "mensagem entregue ao WhatsApp pela ponte para " + chatId };
  } catch (e) {
    return { ok: false, erro: "Não consegui registrar o envio na ponte agora." };
  }
}

async function mandarWhatsapp(telefone, texto, chatId, nome) {
  let destino = chatId || telefone;
  if (!destino && nome) destino = await chatIdDe(nome);
  if (destino) {
    // ponte ao vivo e legível pelo navegador: envia direto
    const p = await ponteInfo();
    if (p) {
      const pelaPonte = await ponteSend(destino, texto);
      if (pelaPonte.ok) return pelaPonte;
    }
    // caminho seguro: fila de comandos no Supabase (o agente ptwa envia de verdade)
    const peloComando = await comandoEnviar(destino, texto);
    if (peloComando.ok) return peloComando;
    // tudo falhou: cai para o wa.me abaixo com o número
    if (!chatId && /^[0-9+]+$/.test(String(destino))) telefone = destino;
  }
  const digits = (telefone || "").replace(/[^0-9]/g, "");
  if (digits.length < 10) {
    return { ok: false, erro: "Número inválido ou incompleto. Preciso do número com DDD; se for fora do Brasil, com o código do país." };
  }
  const numero = digits.startsWith("55") && digits.length >= 12 ? digits : "55" + digits;
  const msg = (texto || "").trim();
  if (!msg) {
    return { ok: false, erro: "Mensagem vazia: diga o texto que devo preparar." };
  }
  const link = "https://wa.me/" + numero + "?text=" + encodeURIComponent(msg);
  try {
    window.open(link, "_blank");
  } catch (e) { /* segue */ }
  return { ok: true, abriu: "o WhatsApp com a mensagem pronta para " + numero + "; o Claudio confirma o envio com um toque no botão enviar" };
}

// Nomes dos chats da ponte (cache 60s)
let ponteNomesCache = null;
let ponteNomesEm = 0;
async function ponteNomes() {
  if (ponteNomesCache && Date.now() - ponteNomesEm < 60000) return ponteNomesCache;
  const p = await ponteInfo();
  if (!p || !p.dashboard || !p.dashboard_key || !p.session_id) return null;
  try {
    const r = await fetch(p.dashboard.replace(/\/$/, "") + "/api/sessions/" + p.session_id + "/chats", {
      headers: { "X-API-Key": p.dashboard_key }
    });
    if (!r.ok) return null;
    const d = await r.json();
    const arr = Array.isArray(d) ? d : (d.data || d.messages || []);
    const mapa = {};
    for (const c of arr) {
      const cid = String(c.chatId ?? c.id ?? "");
      if (cid) mapa[cid] = String(c.name ?? c.contactName ?? c.pushname ?? "") || cid;
    }
    ponteNomesCache = mapa;
    ponteNomesEm = Date.now();
    return mapa;
  } catch (e) {
    return null;
  }
}

async function getMessages() {
  try {
    // 1) ponte ptwa ao vivo: mensagens completas do WhatsApp (não só notificações)
    const inbox = await ponteInbox();
    if (inbox !== null) {
      if (!inbox.length) {
        return { novas: 0, origem: "ponte", aviso: "Nenhuma mensagem nova chegou no WhatsApp pela ponte." };
      }
      const nomes = (await ponteNomes()) || {};
      // persiste no histórico (Supabase) com o nome do contato
      for (const m of inbox) {
        try {
          await supabaseRequest(MESSAGES_TABLE, {
            method: "POST",
            body: JSON.stringify({
              app: "whatsapp",
              remetente: nomes[m.chatId] || (m.chatId || "").split("@")[0],
              texto: m.text || "",
              recebida: m.at || new Date().toISOString()
            }),
            headers: { "Prefer": "return=minimal" }
          });
        } catch (e) { /* segue */ }
      }
      return {
        novas: inbox.length,
        origem: "ponte",
        mensagens: inbox.map(m => ({
          de: nomes[m.chatId] || (m.chatId || "").split("@")[0],
          texto: m.text || "",
          chat_id: m.chatId || "",
          quando: m.at ? new Date(m.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : ""
        }))
      };
    }
    // 2) sem ponte: notificações nativas do celular
    const pluginN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener;
    if (pluginN && pluginN.notificacaoStatus) {
      try {
        const st = await pluginN.notificacaoStatus();
        if (st && st.ativo === false) {
          try { if (pluginN.openSettings) pluginN.openSettings(); } catch (e) { }
          return { erro: "O Alfi está sem acesso às notificações do celular. Abri a tela de acesso; toque no Alfi e ative o acesso às notificações." };
        }
      } catch (e) { /* segue sem diagnóstico */ }
    }
    const response = await supabaseRequest(`${MESSAGES_TABLE}?select=id,remetente,texto,recebida,chat_id&lida=eq.false&order=recebida.desc&limit=15`);
    const rows = await response.json();
    if (!rows.length) {
      return { novas: 0, aviso: "Nenhuma mensagem nova do WhatsApp foi capturada. Se você esperava mensagens, o acesso às notificações pode ter sido desligado ou nenhum aviso chegou desde o último pedido." };
    }
    for (const row of rows) {
      try {
        await supabaseRequest(`${MESSAGES_TABLE}?id=eq.${encodeURIComponent(row.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ lida: true }),
          headers: { "Prefer": "return=minimal" }
        });
      } catch (e) { /* deixa como não lida */ }
    }
    return {
      novas: rows.length,
      mensagens: rows.map(r => ({
        de: r.remetente,
        texto: r.texto,
        chat_id: r.chat_id || "",
        quando: new Date(r.recebida).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      }))
    };
  } catch (e) {
    return { aviso: "Não consegui acessar as mensagens agora." };
  }
}

async function mensagensDe(nome) {
  const busca = normalizarTexto(nome || "");
  if (!busca) return { erro: "Diga o nome da pessoa." };
  try {
    const r = await supabaseRequest(`${MESSAGES_TABLE}?select=remetente,texto,recebida,lida,chat_id&order=recebida.desc&limit=200`);
    const rows = await r.json();
    const achadas = rows.filter(x => normalizarTexto(x.remetente || "").includes(busca));
    if (!achadas.length) {
      return { nenhuma: true, aviso: "Não encontrei mensagens de " + nome + " no histórico capturado até agora." };
    }
    const contato = achadas[0].remetente;
    const chat_id = achadas[0].chat_id || await chatIdDe(contato);
    return {
      contato: contato,
      chat_id: chat_id || undefined,
      total: achadas.length,
      mensagens: achadas.slice(0, 5).map(x => ({
        texto: x.texto,
        quando: new Date(x.recebida).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      }))
    };
  } catch (e) {
    return { erro: "Não consegui consultar o histórico agora." };
  }
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_weather",
      description: "Obtém o tempo atual e a previsão para hoje e amanhã; sem cidade, usa a localização atual do celular",
      parameters: {
        type: "object",
        properties: {
          cidade: { type: "string", description: "Nome da cidade, ex.: São Paulo; vazio para a localização atual do celular" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_news",
      description: "Obtém as principais notícias do dia no Brasil; pode filtrar por um assunto específico",
      parameters: {
        type: "object",
        properties: {
          assunto: { type: "string", description: "Assunto opcional para filtrar, ex.: economia, esportes, política, Brasil. Vazio para as manchetes gerais do dia." }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "transito",
      description: "Verifica o trânsito ao vivo perto da localização atual, informando ocorrências como congestionamentos, acidentes, obras e vias fechadas",
      parameters: {
        type: "object",
        properties: {},
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_route",
      description: "Calcula a rota de carro entre dois endereços ou lugares, informando distância, tempo estimado e trânsito ao vivo; pode abrir a rota no GPS do celular",
      parameters: {
        type: "object",
        properties: {
          origem: { type: "string", description: "Endereço ou lugar de partida; vazio para a localização atual do celular" },
          destino: { type: "string", description: "Endereço ou lugar de chegada" },
          abrir: { type: "boolean", description: "True para abrir a rota no GPS do celular" }
        },
        required: ["destino"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "search_web",
      description: "Pesquisa no Google fatos, pessoas, lugares, empresas e assuntos atuais que não constam na memória",
      parameters: {
        type: "object",
        properties: {
          consulta: { type: "string", description: "O que pesquisar, em português, ex.: quem é o prefeito de Recife" }
        },
        required: ["consulta"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "onde_estou",
      description: "Descobre o lugar atual pelo GPS do celular: rua, bairro e cidade",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function",
    function: {
      name: "anotar_compromisso",
      description: "Registra um compromisso na agenda com data e hora, para o Alfi avisar 30 minutos antes e na hora exata",
      parameters: {
        type: "object",
        properties: {
          descricao: { type: "string", description: "O compromisso, ex.: reunião na escola da Maria Alice" },
          data_hora: { type: "string", description: "Data e hora no formato AAAA-MM-DDTHH:MM:SS-03:00" }
        },
        required: ["descricao", "data_hora"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "listar_compromissos",
      description: "Lista os compromissos futuros da agenda",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function",
    function: {
      name: "cancelar_compromisso",
      description: "Cancela compromissos da agenda; use todos para apagar tudo",
      parameters: {
        type: "object",
        properties: {
          consulta: { type: "string", description: "Parte do texto do compromisso, ou todos" }
        },
        required: ["consulta"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "ver_pessoas",
      description: "Olha pela câmera do celular e diz quem está presente, reconhecendo rostos de pessoas já ensinadas",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function",
    function: {
      name: "aprender_pessoa",
      description: "Grava o rosto de uma pessoa pela câmera para reconhecê-la no futuro",
      parameters: {
        type: "object",
        properties: {
          nome: { type: "string", description: "Nome da pessoa, ex.: Roseane" }
        },
        required: ["nome"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_messages",
      description: "Lê as mensagens novas do WhatsApp que chegaram no celular e as marca como lidas",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function",
    function: {
      name: "mensagem_de",
      description: "Busca no histórico as últimas mensagens recebidas de uma pessoa específica pelo nome, mesmo que já tenham sido lidas",
      parameters: {
        type: "object",
        properties: {
          nome: { type: "string", description: "Nome (ou parte do nome) da pessoa, ex.: Nilson, Roseane" }
        },
        required: ["nome"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "mandar_whatsapp",
      description: "Prepara uma mensagem de WhatsApp: abre o WhatsApp com o texto pronto para o contato escolhido; o Claudio confirma o envio com um toque",
      parameters: {
        type: "object",
        properties: {
          telefone: { type: "string", description: "Número do destinatário com DDD, só dígitos, ex.: 11987654321; fora do Brasil com código do país" },
          texto: { type: "string", description: "Texto da mensagem a preparar" },
          chat_id: { type: "string", description: "ChatId do WhatsApp (ex.: 5511999999999@c.us) — use-o, em vez do telefone, quando for responder uma mensagem recebida" },
          nome: { type: "string", description: "Nome do contato — a ponte resolve o chat sozinha; use quando souber só o nome (ex.: responder para a Roseane)" }
        },
        required: ["texto"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "dial_phone",
      description: "Abre o discador do celular com o número pronto para ligar; o Claudio confirma a chamada com um toque",
      parameters: {
        type: "object",
        properties: {
          numero: { type: "string", description: "Número de telefone com DDD, só dígitos, ex.: 11987654321" }
        },
        required: ["numero"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "remember",
      description: "Guarda uma informação na memória de longo prazo sobre Claudio, sua família, rotinas, preferências ou compromissos",
      parameters: {
        type: "object",
        properties: {
          fato: { type: "string", description: "A informação a ser guardada, escrita de forma clara e completa" }
        },
        required: ["fato"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "forget",
      description: "Apaga da memória informações que correspondam à consulta",
      parameters: {
        type: "object",
        properties: {
          consulta: { type: "string", description: "Palavras-chave do que deve ser apagado" }
        },
        required: ["consulta"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "ver_imagem",
      description: "Tira uma foto pela câmera na hora e analisa o que está sendo mostrado; lê documentos, papéis e textos fotográfados e descreve objetos, pessoas e lugares. Use quando o Claudio pedir para olhar, ver, ler ou analisar algo pela câmera",
      parameters: {
        type: "object",
        properties: {
          pergunta: { type: "string", description: "O que procurar ou fazer com a imagem; vazio para descrever tudo" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "telemetria",
      description: "Lê o estado do aparelho: nível da bateria, se está carregando, conexão de internet e velocidade",
      parameters: {
        type: "object",
        properties: {},
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "modo_foco",
      description: "Ativa ou desativa o Modo Foco: silencia os avisos da agenda e cancela os alarmes nativos para não interromper; ao desativar, tudo volta",
      parameters: {
        type: "object",
        properties: {
          ativo: { type: "boolean", description: "True para ativar o Modo Foco, false para desativar" }
        },
        required: ["ativo"]
      }
    }
  }
];

const orb = document.getElementById("orb");
const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const textForm = document.getElementById("text-form");
const textInput = document.getElementById("text-input");

const history = [
  { role: "system", content: SYSTEM_PROMPT }
];

window.addEventListener("error", (event) => {
  const detalhe = (event && event.message) || "erro desconhecido";
  addMessage("error", "Erro interno: " + detalhe);
  setStatus("Encontrei uma falha interna.", "idle");
});

window.addEventListener("unhandledrejection", (event) => {
  const motivo = event && event.reason && event.reason.message ? event.reason.message : "falha desconhecida";
  addMessage("error", "Falha interna: " + motivo);
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const NativeSpeechRecognition = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener) || null;
let recognition = null;
let pendingInterim = "";
let wakeMode = true;
let escutaAtiva = false;
let manualStop = false;
let busy = false;
let audioPlayer = new Audio();
let speakSession = 0;
let speechifyVoiceId = localStorage.getItem("edi-speechify-voice") || "";
let speechifyModel = localStorage.getItem("edi-speechify-model") || "";
let speechifyKeyIndex = parseInt(localStorage.getItem("edi-speechify-key") || "0", 10) || 0;
if (speechifyKeyIndex >= SPEECHIFY_API_KEYS.length) speechifyKeyIndex = 0;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = curr;
  }
  return prev[n];
}

function normalizeWord(word) {
  return word.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
}

function matchesWake(word) {
  if (!word) return false;
  if (WAKE_EXCECOES.includes(word)) return false;
  if (word.startsWith("alfi")) return true;
  if (WAKE_VARIANTS.includes(word)) return true;
  if (word.length >= 3 && levenshtein(word, "alfi") <= 1) return true;
  if (word.length >= 4) {
    return WAKE_VARIANTS.some(v => levenshtein(word, v) <= 1);
  }
  return false;
}

function extractCommand(alternatives) {
  for (const text of alternatives) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const limit = Math.min(words.length, 3);
    for (let i = 0; i < limit; i++) {
      if (matchesWake(normalizeWord(words[i]))) {
        const lower = text.toLowerCase();
        const idx = lower.indexOf(words[i].toLowerCase());
        return text.slice(idx + words[i].length).replace(/^[\s,.!?;:]+/, "").trim();
      }
    }
  }
  return null;
}

async function discoverSpeechifyVoice() {
  if (!SPEECHIFY_API_KEYS.length) {
    speechifyVoiceId = "";
    return;
  }
  const variants = [
    "?type=shared&locale=pt-BR&limit=200",
    "?type=shared&locale=pt&limit=200",
    "?type=shared&limit=200"
  ];
  for (const qs of variants) {
    for (const apiKey of SPEECHIFY_API_KEYS) {
    try {
      const response = await fetch(SPEECHIFY_VOICES_URL + qs, {
        headers: { "Authorization": "Bearer " + apiKey }
      });
      if (!response.ok) continue;
      const data = await response.json();
      const items = Array.isArray(data) ? data : (data.voices || data.items || data.data || []);
      const wanted = items.find(v => (v.display_name || v.name || "").toLowerCase().includes(SPEECHIFY_VOICE_NAME))
        || items.find(v => (v.gender || (v.labels && v.labels.gender) || "").toString().toLowerCase().startsWith("m"));
      if (wanted && (wanted.id || wanted.voice_id)) {
        speechifyVoiceId = wanted.id || wanted.voice_id;
        localStorage.setItem("edi-speechify-voice", speechifyVoiceId);
        return;
      }
    } catch (e) { /* try next variant */ }
    }
  }
  if (!speechifyVoiceId) speechifyVoiceId = SPEECHIFY_FALLBACK_VOICE;
}
discoverSpeechifyVoice();

function handleVoiceResult(event) {
  let finalText = "";
  let interimText = "";
  let confidence = 0;
  const alternatives = [];
  for (let i = event.resultIndex; i < event.results.length; i++) {
    const result = event.results[i];
    if (result.isFinal) {
      finalText += result[0].transcript;
      confidence = Math.max(confidence, result[0].confidence || 0);
      for (let j = 0; j < result.length; j++) {
        const alt = result[j].transcript.trim();
        if (alt && !alternatives.includes(alt)) alternatives.push(alt);
      }
    } else {
      interimText += result[0].transcript;
    }
  }
  if (finalText.trim()) {
    if (silencioTimer) { clearTimeout(silencioTimer); silencioTimer = null; }
    pendingInterim = "";
    handleUtterance(finalText.trim(), true, confidence, alternatives);
  } else if (interimText.trim()) {
    pendingInterim = interimText.trim();
    setStatus(`“${pendingInterim}”`, "listening");
    programarProcessamentoPausa();
  }
}

let silencioTimer = null;

function programarProcessamentoPausa() {
  if (silencioTimer) clearTimeout(silencioTimer);
  silencioTimer = setTimeout(() => {
    silencioTimer = null;
    const t = pendingInterim;
    if (!t || busy) return;
    pendingInterim = "";
    handleUtterance(t, true, 0, [t]);
  }, 1300);
}

function handleVoiceError(event) {
  if (event.error === "not-allowed" || event.error === "service-not-allowed") {
    setStatus("Microfone bloqueado. Vá em Configurações → Aplicativos → Alfi → Permissões → Microfone → Permitir.", "idle");
    addMessage("error", "Permissão de microfone negada. Autorize em Configurações → Aplicativos → Alfi → Permissões → Microfone → Permitir e abra o app de novo.");
    wakeMode = false;
  } else if (event.error === "no-speech") {
    setStatus("Não ouvi nada. Tente novamente.", "idle");
  } else {
    setStatus("Erro no microfone: " + event.error, "idle");
  }
  if (!busy) orb.classList.remove("listening");
}

function handleVoiceEnd() {
  if (silencioTimer) { clearTimeout(silencioTimer); silencioTimer = null; }
  if (!busy) orb.classList.remove("listening");
  const aproximado = pendingInterim;
  pendingInterim = "";
  if (!busy && wakeMode && !manualStop) {
    if (aproximado) {
      handleUtterance(aproximado, true, 0, [aproximado]);
      return;
    }
    setTimeout(() => {
      if (wakeMode && !busy) {
        startListening();
      }
    }, 300);
  }
}

function buildBrowserRecognition() {
  const recognition = new SpeechRecognition();
  recognition.lang = "pt-BR";
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;
  recognition.continuous = false;

  recognition.onstart = () => setStatus("Ouvindo… fale agora", "listening");
  recognition.onresult = handleVoiceResult;
  recognition.onerror = handleVoiceError;
  recognition.onend = handleVoiceEnd;
  return recognition;
}

function startListening() {
  if (recognition && recognition._listening) return;
  if (NativeSpeechRecognition) {
    recognition = createNativeRecognition();
  } else if (SpeechRecognition) {
    recognition = buildBrowserRecognition();
  }
  if (!recognition) return;
  try { recognition.start(); } catch (e) { setStatus("Aguarde um instante e toque novamente.", "idle"); }
}

async function appVoiceDiagnostics() {
  try {
    const st = await window.Capacitor.Plugins.NotificationListener.micStatus();
    addMessage("hint", `Mic: ${st.granted ? "autorizado" : "NEGADO"} · Voz: ${st.available === false ? "indisponível" : "ok"} · ${st.pkg} (Android ${st.sdk})`);
    if (st && st.granted === false) {
      addMessage("hint", "Dica: autorize o microfone como ‘Permitir o tempo todo’, nunca como ‘Só desta vez’.");
    }
  } catch (e) {
    addMessage("error", "Diagnóstico de voz: " + ((e && e.message) || e));
  }
}

if (NativeSpeechRecognition) {
  appVoiceDiagnostics();
  setStatus("Ouvindo… fale.", "listening");
  startListening();
} else if (SpeechRecognition) {
  recognition = buildBrowserRecognition();
} else {
  setStatus("Seu navegador não suporta voz. Use o campo de texto abaixo.", "idle");
}

function createNativeRecognition() {
  const plugin = window.Capacitor.Plugins.NotificationListener;
  const rec = {
    lang: "pt-BR",
    interimResults: true,
    maxAlternatives: 3,
    onstart: null,
    onresult: null,
    onerror: null,
    onend: null,
    _listening: false,
    async start() {
      if (rec._listening) return;
      rec._listening = true;
      if (rec.onstart) rec.onstart();
      let parciais = null;
      try {
        parciais = await plugin.addListener("recognitionPartial", (data) => {
          const t = (data && data.transcript) || "";
          if (t) {
            pendingInterim = t;
            setStatus(`“${t}”`, "listening");
          }
        });
      } catch (e) { parciais = null; }
      const encerrar = () => {
        rec._listening = false;
        if (parciais) { try { parciais.remove(); } catch (e) { /* removido */ } parciais = null; }
      };
      const tentarOuvir = () => Promise.race([
        plugin.startRecognition({ language: rec.lang || "pt-BR", maxResults: 3 }),
        new Promise((_, reject) => setTimeout(() => reject({ code: "no-speech", message: "Não ouvi nada" }), 15000))
      ]);
      const entregar = (result) => {
        const alts = ((result && result.alternatives) || []).map((a, i) => ({
          transcript: a.transcript,
          confidence: a.confidence || (i === 0 ? 0.9 : 0.5)
        }));
        if (alts.length && rec.onresult) {
          rec.onresult({
            resultIndex: 0,
            results: [Object.assign(alts, { isFinal: true })]
          });
        }
      };
      const falhou = async (err) => {
        const code = (err && err.code) || "";
        const msg = (err && err.message) || String(err);
        encerrar();
        if (code === "not-allowed" || /permiss/i.test(msg)) {
          wakeMode = false;
          let st = null;
          try { st = await plugin.micStatus(); } catch (e3) { st = { erro: String((e3 && e3.message) || e3) }; }
          encerrar();
          if (st && st.granted && st.available !== false) {
            addMessage("error", "A permissão do Alfi está certa, mas o serviço de voz do Google está sem microfone. Vá em Configurações → Apps → Google → Permissões → Microfone → Permitir o tempo todo. Estado: " + JSON.stringify(st));
          } else {
            try { await plugin.openAppSettings({}); } catch (e4) { /* segue */ }
            addMessage("error", "Microfone negado pelo Android. Na tela aberta: Permissões → Microfone → Permitir o tempo todo (evite ‘Só desta vez’), volte e toque no núcleo. Estado: " + JSON.stringify(st));
          }
          if (rec.onend) rec.onend();
          return;
        }
        if (code === "unavailable") {
          setStatus("Reconhecimento de voz indisponível neste aparelho. Use o campo de texto.", "idle");
        } else if (code === "network") {
          setStatus("Sem internet para ouvir. Verifique a conexão e tente de novo.", "idle");
        } else if (code !== "no-speech" && !/ouvi|entendi/i.test(msg)) {
          setStatus("Falha na voz: " + msg, "idle");
        } else {
          if (rec.onerror) rec.onerror({ error: "no-speech" });
        }
        if (rec.onend) rec.onend();
      };
      try {
        for (let tentativa = 1; tentativa <= 2; tentativa++) {
          try {
            const result = await tentarOuvir();
            encerrar();
            entregar(result);
            if (rec.onend) rec.onend();
            return;
          } catch (err) {
            const code = (err && err.code) || "";
            const msg = (err && err.message) || String(err);
            if ((code === "not-allowed" || /permiss/i.test(msg)) && tentativa === 1) {
              try { await plugin.requestMic(); } catch (e2) { /* segue para o diagnóstico */ }
              continue;
            }
            await falhou(err);
            return;
          }
        }
      } catch (fatal) {
        encerrar();
        addMessage("error", "Falha de voz: " + ((fatal && fatal.message) || fatal));
        if (rec.onend) rec.onend();
      }
    },
    stop() {
      rec._listening = false;
      try { plugin.stopRecognition(); } catch (e) { /* já parado */ }
    },
    abort() { rec.stop(); }
  };
  rec.onstart = () => setStatus("Ouvindo… fale agora", "listening");
  rec.onresult = handleVoiceResult;
  rec.onerror = handleVoiceError;
  rec.onend = handleVoiceEnd;
  return rec;
}

orb.addEventListener("click", () => {
  if (!recognition) {
    textInput.focus();
    return;
  }
  if (orb.classList.contains("listening")) {
    manualStop = true;
    escutaAtiva = false;
    recognition.stop();
    setStatus("Escuta pausada. Toque de novo para falar.", "idle");
    return;
  }
  escutaAtiva = true;
  wakeMode = true;
  manualStop = false;
  startListening();
});

textForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = textInput.value.trim();
  if (!text || busy) return;
  textInput.value = "";
  handleUtterance(text, false);
});

function stopSpeaking() {
  speakSession++;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (audioPlayer) {
    audioPlayer.pause();
    audioPlayer.src = "";
  }
  orb.classList.remove("speaking");
  if (!busy) setStatus("Ao seu dispor.", "idle");
}

async function handleUtterance(text, fromVoice = true, confidence = 0, alternatives = null) {
  if (busy) return;
  busy = true;
  manualStop = false;

  let command = text;
  if (fromVoice) {
    const limpo = command.replace(/[.,!?]/g, "").trim();
    if (escutaAtiva && /^(obrigad[oa]|valeu|muito obrigad[oa])$/.test(limpo)) {
      escutaAtiva = false;
      manualStop = false;
      orb.classList.remove("listening", "thinking", "speaking");
      setStatus("Escuta desligada. Diga Alfi para ativar.", "idle");
      await speak("Por nada, senhor.");
      busy = false;
      return;
    }
    if (!escutaAtiva) {
      const despertado = extractCommand(alternatives || [text]);
      if (despertado === null) {
        busy = false;
        return;
      }
      escutaAtiva = true;
      if (!despertado) {
        await speak("Pois não, senhor?");
        busy = false;
        return;
      }
      command = despertado;
    }
  }

  const comandoBaixo = command.toLowerCase().replace(/[.,!?;:]/g, "").trim();
  if (/^(ativar|abrir|mostrar)( o)? manual$/.test(comandoBaixo)) {
    textForm.classList.remove("hidden");
    setStatus("Modo manual ativado.", "idle");
    await speak("Modo manual ativado, senhor.");
    busy = false;
    return;
  }
  if (/^(desativar|fechar|sair do|esconder)( o)? manual$/.test(comandoBaixo)) {
    textForm.classList.add("hidden");
    setStatus("Modo manual desativado.", "idle");
    await speak("Modo manual desativado.");
    busy = false;
    return;
  }

  if (fromVoice && confidence > 0 && confidence < 0.15) {
    addMessage("user", text);
    await speak("Desculpe, não consegui entender bem. Pode repetir, senhor?");
    busy = false;
    orb.classList.remove("thinking", "speaking");
    if (wakeMode) {
      setStatus('Ouvindo… fale.', "idle");
      startListening();
    } else {
      setStatus("Toque no núcleo para falar de novo.", "idle");
    }
    return;
  }

  addMessage("user", text);
  setStatus("Pensando…", "thinking");
  orb.classList.remove("listening");
  orb.classList.add("thinking");

  lastChatNote = describeLastChat(new Date());
  try { localStorage.setItem(LAST_CHAT_KEY, new Date().toISOString()); } catch (e) { /* private mode */ }

  try { await aprenderLocal(command); } catch (e) { /* aprendizado é best-effort */ }
  history.push({ role: "user", content: command });
  while (history.length > 9) {
    let fim = 1;
    while (fim < history.length && !(history[fim].role === "assistant" && !(history[fim].tool_calls && history[fim].tool_calls.length))) fim++;
    history.splice(1, Math.min(fim, history.length - 1));
  }

  try {
    const reply = await askGroq();
    history.push({ role: "assistant", content: reply });
    addMessage("edi", reply);
    guardarCache(command, reply);
    await speak(reply);
  } catch (error) {
    const daMemoria = respostaLocal(command);
    if (daMemoria) {
      history.push({ role: "assistant", content: daMemoria });
      addMessage("edi", daMemoria);
      setStatus("Sem internet — respondi de memória.", "speaking");
      orb.classList.remove("thinking");
      orb.classList.add("speaking");
      await speak(daMemoria);
      return;
    }
    history.pop();
    const message = error && error.message ? error.message : "Falha de conexão.";
    addMessage("error", message);
    setStatus("Encontrei um problema.", "idle");
    await speak("Desculpe, encontrei um problema.");
  } finally {
    busy = false;
    orb.classList.remove("thinking", "speaking");
    if (wakeMode) {
      setStatus('Ouvindo… fale.', "idle");
      startListening();
    } else {
      setStatus("Toque no núcleo para falar de novo.", "idle");
    }
  }
}

function memoriasRelevantes(comando, limite = 14) {
  if (memories.length <= limite + 5) return memories;
  const pontuadas = memories.map((m, i) => {
    const relevancia = similaridade(comando, m.text);
    const recencia = Math.max(0, 1 - (memories.length - 1 - i) / memories.length) * 0.2;
    return { m: m, nota: relevancia + recencia };
  }).sort((a, b) => b.nota - a.nota);
  const escolhidas = new Set(pontuadas.slice(0, limite).map(p => p.m));
  return memories.filter(m => escolhidas.has(m));
}

function injectDateTime() {
  const now = new Date();
  const formatted = now.toLocaleString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo"
  });
  let comando = "";
  for (let i = history.length - 1; i >= 1; i--) {
    if (history[i].role === "user") { comando = history[i].content || ""; break; }
  }
  let context = SYSTEM_PROMPT + `\n\nData e hora atuais: ${formatted} (horário de Brasília).`;
  if (lastChatNote) context += "\n\n" + lastChatNote;
  if (memories.length) {
    const relevantes = memoriasRelevantes(comando);
    context += "\n\nMemórias de longo prazo sobre Claudio:" + (relevantes.length < memories.length ? ` (as ${relevantes.length} mais relevantes de ${memories.length})` : "") + "\n" + relevantes.map(m => {
      const quando = m.em ? new Date(m.em).toLocaleDateString("pt-BR") : "";
      return `- ${quando ? "(" + quando + ") " : ""}${m.text}`;
    }).join("\n");
  } else {
    context += "\n\nA memória de longo prazo está vazia.";
  }
  if (modoFoco) context += "\n\nO MODO FOCO está ativo: os avisos da agenda estão silenciados.";
  history[0] = { role: "system", content: context };
}

let LLM_PROVIDERS = [];
let llmAtivo = 0;
let chavesProntas = null;

function construirProvedores(config) {
  const provedores = [];
  let indice = 1;
  for (const item of config) {
    const valor = (item.valor || "").trim();
    if (!valor) continue;
    if (item.chave === "mistral") {
      provedores.push({ nome: "Mistral", url: MISTRAL_API_URL, key: valor, model: MISTRAL_MODEL });
    } else if (/^groq(_\d+)?$/.test(item.chave)) {
      provedores.push({ nome: "Groq " + indice, url: GROQ_API_URL, key: valor, model: GROQ_MODEL });
      indice++;
    }
  }
  return provedores;
}

async function carregarChaves() {
  try {
    const response = await supabaseRequest(`${CONFIG_TABLE}?select=chave,valor&order=chave.asc`);
    const config = await response.json();
    LLM_PROVIDERS = construirProvedores(config);
    const fala = config.find(item => item.chave === "speechify");
    SPEECHIFY_API_KEYS = fala ? fala.valor.split(",").map(k => k.trim()).filter(Boolean) : [];
    const busca = config.find(item => item.chave === "serpapi");
    SERPAPI_KEY = busca ? busca.valor.trim() : "";
    const mapa = config.find(item => item.chave === "tomtom");
    TOMTOM_KEY = mapa ? mapa.valor.trim() : "";
    if (!LLM_PROVIDERS.length) addMessage("error", "Nenhuma chave de inteligência no Supabase (tabela config).");
  } catch (e) {
    addMessage("error", "Não consegui ler as chaves no Supabase: " + ((e && e.message) || e));
  }
  return LLM_PROVIDERS.length > 0;
}

function aguardarChaves() {
  if (!chavesProntas) chavesProntas = carregarChaves();
  return chavesProntas;
}

const FUNCOES_URL = SUPABASE_URL + "/functions/v1/alfi/";

async function chamarFuncao(acao, corpo, tipoAceito) {
  if (!funcaoAlfiAtiva) {
    if (Date.now() - funcaoAlfiDesde < 600000) throw new Error("função indisponível");
    funcaoAlfiAtiva = true;
    funcaoAlfiFalhas = 0;
  }
  const response = await fetch(FUNCOES_URL + acao, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY
    },
    body: JSON.stringify(corpo || {})
  });
  if (!response.ok) {
    if (response.status === 404) {
      funcaoAlfiFalhas++;
      if (funcaoAlfiFalhas >= 2) {
        funcaoAlfiAtiva = false;
        funcaoAlfiDesde = Date.now();
      }
    }
    throw new Error("função " + response.status);
  }
  funcaoAlfiAtiva = true;
  funcaoAlfiFalhas = 0;
  const tipo = response.headers.get("Content-Type") || "";
  if (tipoAceito === "audio") {
    if (!tipo.includes("audio")) throw new Error("voz indisponível");
    return response;
  }
  const data = await response.json();
  if (data && data.error) throw new Error(String(data.error));
  return data;
}

async function askGroq() {
  await aguardarChaves();
  respostaVolatil = false;
  for (let hop = 0; hop < 3; hop++) {
    injectDateTime();
    let data = null;
    let erro = "Falha de conexão.";
    try {
      data = await chamarFuncao("chat", {
        messages: history,
        tools: TOOLS,
        temperature: 0.6,
        max_tokens: 300,
        reasoning_effort: "low"
      });
    } catch (e) { /* sem função ainda: usa as chaves diretas */ }
    for (let tentativa = 0; !data && tentativa < LLM_PROVIDERS.length + 1; tentativa++) {
      const provedor = LLM_PROVIDERS[(llmAtivo + tentativa) % LLM_PROVIDERS.length];
      if (!provedor || provedor.morta) continue;
      try {
        const response = await fetch(provedor.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + provedor.key
          },
          body: JSON.stringify({
            model: provedor.model,
            messages: history,
            tools: TOOLS,
            temperature: 0.6,
            max_tokens: 300,
            ...(provedor.nome.indexOf("Mistral") === -1 ? { reasoning_effort: "low" } : {})
          })
        });
        if (response.ok) {
          data = await response.json();
          llmAtivo = LLM_PROVIDERS.indexOf(provedor);
          break;
        }
        erro = response.status + " " + response.statusText;
        try {
          const detalhe = await response.json();
          if (detalhe.error && detalhe.error.message) erro = detalhe.error.message.split(".")[0];
        } catch (e) { /* mantém o status */ }
        if (response.status === 401 || response.status === 403) {
          provedor.morta = true;
          erro = "Chave inválida no Supabase (" + provedor.nome + ").";
        }
      } catch (e) {
        erro = (e && e.message) || erro;
      }
      if (tentativa < LLM_PROVIDERS.length) {
        const pausa = provedor.morta || erro.indexOf("Chave inválida") === 0 ? 0 : (erro.indexOf("429") !== -1 ? 1500 : 2500);
        if (pausa) await new Promise(r => setTimeout(r, pausa));
      }
    }
    if (!data) {
      const vivas = LLM_PROVIDERS.filter(p => !p.morta).length;
      throw new Error(vivas ? (erro || "Nenhum cérebro disponível agora; tente de novo em instantes.") : "Nenhuma chave de inteligência válida no Supabase, senhor. Precisamos atualizar as chaves do Groq.");
    }

    const message = data.choices && data.choices[0] && data.choices[0].message;
    if (!message) return "Não consegui formular uma resposta.";

    if (message.tool_calls && message.tool_calls.length) {
      history.push(message);
      for (const call of message.tool_calls) {
        let result = "{}";
        if (FERRAMENTAS_Volateis.has(call.function.name)) respostaVolatil = true;
        try {
          const args = JSON.parse(call.function.arguments || "{}");
          if (call.function.name === "get_weather") {
            result = JSON.stringify(await getWeather(args.cidade || ""));
          } else if (call.function.name === "get_news") {
            result = JSON.stringify(await getNews(args.assunto || ""));
          } else if (call.function.name === "search_web") {
            result = JSON.stringify(await searchWeb(args.consulta || ""));
          } else if (call.function.name === "anotar_compromisso") {
            result = JSON.stringify(await anotarCompromisso((args.descricao || "").trim(), (args.data_hora || "").trim()));
          } else if (call.function.name === "listar_compromissos") {
            result = JSON.stringify(await listarCompromissos());
          } else if (call.function.name === "cancelar_compromisso") {
            result = JSON.stringify(await cancelarCompromisso((args.consulta || "").trim()));
          } else if (call.function.name === "onde_estou") {
            result = JSON.stringify(await ondeEstou());
          } else if (call.function.name === "ver_pessoas") {
            result = JSON.stringify(await verPessoas());
          } else if (call.function.name === "aprender_pessoa") {
            result = JSON.stringify(await aprenderPessoa((args.nome || "").trim()));
          } else if (call.function.name === "transito") {
            result = JSON.stringify(await transitoPerto());
          } else if (call.function.name === "get_route") {
            result = JSON.stringify(await getRoute(args.destino || "", args.origem || "", !!args.abrir));
          } else if (call.function.name === "get_messages") {
            result = JSON.stringify(await getMessages());
          } else if (call.function.name === "dial_phone") {
            result = JSON.stringify(await dialPhone(args.numero || ""));
          } else if (call.function.name === "mensagem_de") {
            result = JSON.stringify(await mensagensDe(args.nome || ""));
          } else if (call.function.name === "mandar_whatsapp") {
            result = JSON.stringify(await mandarWhatsapp(args.telefone || "", args.texto || "", args.chat_id || "", args.nome || ""));
          } else if (call.function.name === "remember") {
            const fato = (args.fato || "").trim();
            if (fato) {
              await rememberFact(fato);
              result = JSON.stringify({ ok: true, total: memories.length });
            } else {
              result = JSON.stringify({ ok: false, erro: "Fato vazio." });
            }
          } else if (call.function.name === "ver_imagem") {
            result = JSON.stringify(await analisarImagem((args.pergunta || "").trim()));
          } else if (call.function.name === "telemetria") {
            const telemetria = await obterTelemetria();
            atualizarAnelBateria(telemetria);
            result = JSON.stringify(telemetria);
          } else if (call.function.name === "modo_foco") {
            result = JSON.stringify(await aplicarModoFoco(!!args.ativo));
          } else if (call.function.name === "forget") {
            const terms = (args.consulta || "").toLowerCase().split(/\s+/).filter(t => t.length > 2);
            const removidas = await forgetFacts(terms);
            result = JSON.stringify({ ok: true, removidas: removidas });
          }
        } catch (e) {
          result = JSON.stringify({ erro: "Não consegui executar a operação." });
        }
        try { painelDeFerramenta(call.function.name, JSON.parse(result)); } catch (e) { /* painel é opcional */ }
        history.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: result });
      }
      continue;
    }

    return cleanReply(message.content ? message.content.trim() : "") || "Não consegui formular uma resposta agora, senhor.";
  }
  return "Não consegui concluir a consulta.";
}

async function getWeather(cidade) {
  let lat = null, lon = null, nomeLocal = null;
  if (cidade) {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cidade)}&count=1&language=pt&format=json`;
    const geoResponse = await fetch(geoUrl);
    if (!geoResponse.ok) return { erro: "Falha ao buscar a cidade." };
    const geoData = await geoResponse.json();
    const place = geoData.results && geoData.results[0];
    if (!place) return { erro: `Não encontrei a cidade ${cidade}.` };
    lat = place.latitude;
    lon = place.longitude;
    nomeLocal = `${place.name}${place.admin1 ? ", " + place.admin1 : ""}`;
  } else {
    let pos = null;
    try { pos = await obterCoordenadas(); } catch (e) {
      if (await pedirPermissaoLocalizacao()) pos = await obterCoordenadas();
    }
    if (!pos) pos = await obterPosicaoAtual();
    if (!pos) return { erro: "Não consegui obter a localização do celular. Pergunte em qual cidade." };
    lat = pos.lat;
    lon = pos.lon;
    nomeLocal = "sua localização";
    try {
      const rev = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=pt-BR&lat=${lat}&lon=${lon}`);
      if (rev.ok) {
        const end = (await rev.json()).address || {};
        const c = end.city || end.town || end.village || end.municipality || "";
        if (c) nomeLocal = `${c}${end.state ? ", " + end.state : ""}`;
      }
    } catch (e) { /* mantém "sua localização" */ }
  }

  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code",
    timezone: "auto",
    forecast_days: "2"
  });
  const weatherResponse = await fetch("https://api.open-meteo.com/v1/forecast?" + params);
  if (!weatherResponse.ok) return { erro: "Falha ao obter a previsão." };
  const weather = await weatherResponse.json();

  const dailyDates = weather.daily.time;
  return {
    local: nomeLocal,
    atual: {
      temperatura: Math.round(weather.current.temperature_2m),
      sensacao: Math.round(weather.current.apparent_temperature),
      umidade: weather.current.relative_humidity_2m,
      condicao: WMO_CODES[weather.current.weather_code] || "condição desconhecida",
      vento_kmh: Math.round(weather.current.wind_speed_10m)
    },
    hoje: {
      data: dailyDates[0],
      maxima: Math.round(weather.daily.temperature_2m_max[0]),
      minima: Math.round(weather.daily.temperature_2m_min[0]),
      chuva_mm: weather.daily.precipitation_sum[0],
      condicao: WMO_CODES[weather.daily.weather_code[0]] || "condição desconhecida"
    },
    amanha: {
      data: dailyDates[1],
      maxima: Math.round(weather.daily.temperature_2m_max[1]),
      minima: Math.round(weather.daily.temperature_2m_min[1]),
      chuva_mm: weather.daily.precipitation_sum[1],
      condicao: WMO_CODES[weather.daily.weather_code[1]] || "condição desconhecida"
    }
  };
}

function splitHeadline(title) {
  const idx = title.lastIndexOf(" - ");
  if (idx > 0) return { titulo: title.slice(0, idx), fonte: title.slice(idx + 3) };
  return { titulo: title, fonte: "" };
}

function formatHour(pubDate) {
  if (!pubDate) return "";
  const date = new Date(pubDate);
  if (isNaN(date)) return "";
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function parseRssXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  return Array.from(doc.querySelectorAll("item"))
    .slice(0, 15)
    .map(item => ({
      title: (item.querySelector("title") || {}).textContent || "",
      pubDate: (item.querySelector("pubDate") || {}).textContent || ""
    }))
    .filter(n => n.title);
}

async function fetchNewsRss(url) {
  const strategies = [
    async () => {
      const response = await fetch("https://api.rss2json.com/v1/api.json?rss_url=" + encodeURIComponent(url) + "&count=15");
      if (!response.ok) throw new Error("rss2json " + response.status);
      const data = await response.json();
      if (data.status !== "ok" || !Array.isArray(data.items)) throw new Error("rss2json falhou");
      return data.items.map(i => ({ title: i.title || "", pubDate: i.pubDate || "" })).filter(n => n.title);
    },
    async () => {
      const response = await fetch("https://api.allorigins.win/raw?url=" + encodeURIComponent(url));
      if (!response.ok) throw new Error("allorigins " + response.status);
      return parseRssXml(await response.text());
    },
    async () => {
      const response = await fetch("https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(url));
      if (!response.ok) throw new Error("codetabs " + response.status);
      return parseRssXml(await response.text());
    }
  ];
  for (const strategy of strategies) {
    try {
      const items = await strategy();
      if (items.length) return items;
    } catch (e) { /* try next source */ }
  }
  return [];
}

async function getNews(assunto) {
  const url = assunto
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(assunto)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`
    : "https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419";
  const items = await fetchNewsRss(url);
  if (!items.length) return { erro: "Não consegui obter as notícias agora." };
  return {
    assunto: assunto || "manchetes do dia",
    total: items.length,
    noticias: items.slice(0, 12).map(n => {
      const { titulo, fonte } = splitHeadline(n.title);
      return { titulo: titulo, fonte: fonte, hora: formatHour(n.pubDate), link: n.link || "" };
    })
  };
}

async function geocodeAddress(endereco) {
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=pt-BR&q=" + encodeURIComponent(endereco);
  const response = await fetch(url, { headers: { "Accept": "application/json" } });
  if (!response.ok) throw new Error("geocoder " + response.status);
  const lista = await response.json();
  if (!lista || !lista.length) throw new Error("endereço não encontrado");
  return { lat: parseFloat(lista[0].lat), lon: parseFloat(lista[0].lon), nome: lista[0].display_name };
}

function obterCoordenadas() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("GPS indisponível neste aparelho."));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      (err) => reject(new Error(err && err.code === 1 ? "Permissão de localização negada." : "Não consegui obter o GPS agora.")),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  });
}

async function pedirPermissaoLocalizacao() {
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener;
  if (plugin && plugin.requestLocation) {
    const r = await plugin.requestLocation();
    return !!(r && r.granted);
  }
  return false;
}

async function ondeEstou() {
  try {
    setStatus("Descobrindo onde estamos…", "thinking");
    let pos = null;
    try {
      pos = await obterCoordenadas();
    } catch (e) {
      if (await pedirPermissaoLocalizacao()) pos = await obterCoordenadas();
      else throw e;
    }
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=pt-BR&lat=${pos.lat}&lon=${pos.lon}`;
    const response = await fetch(url, { headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("geocoder " + response.status);
    const dados = await response.json();
    const end = dados.address || {};
    const rua = end.road || end.pedestrian || "";
    const bairro = end.suburb || end.neighbourhood || end.quarter || "";
    const cidade = end.city || end.town || end.village || end.municipality || "";
    const estado = end.state || "";
    if (!rua && !bairro && !cidade) return { aviso: "Não consegui identificar o lugar com precisão." };
    return { rua: rua, bairro: bairro, cidade: cidade, estado: estado, lat: pos.lat, lon: pos.lon };
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao obter a localização." };
  }
}

function obterPosicaoAtual() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, nome: "sua localização" }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 60000 }
    );
  });
}

async function transitoPerto() {
  await aguardarChaves();
  if (!TOMTOM_KEY) return { erro: "Trânsito ao vivo ainda não configurado no Supabase." };
  try {
    let pos = null;
    try { pos = await obterCoordenadas(); } catch (e) {
      if (await pedirPermissaoLocalizacao()) pos = await obterCoordenadas();
      else throw e;
    }
    if (!pos) pos = await obterPosicaoAtual();
    if (!pos) return { erro: "Não consegui obter a localização atual." };
    const delta = 0.05;
    const bbox = `${pos.lon - delta},${pos.lat - delta},${pos.lon + delta},${pos.lat + delta}`;
    const campos = encodeURIComponent('{incidents{properties{iconCategory,magnitudeOfDelay},geometry{type}}}');
    const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${TOMTOM_KEY}&bbox=${bbox}&fields=${campos}&timeValidityFilter=present`;
    const response = await fetch(url);
    if (!response.ok) throw new Error("trânsito " + response.status);
    const data = await response.json();
    const nomes = {
      0: "ocorrência", 1: "acidente", 2: "neblina", 3: "condição perigosa", 4: "chuva forte",
      5: "gelo na pista", 6: "congestionamento", 7: "faixa fechada", 8: "via fechada",
      9: "obras na pista", 10: "vento forte", 11: "alagamento", 14: "veículo quebrado"
    };
    const itens = (data.incidents || []).slice(0, 8).map(i => {
      const p = (i.properties || {});
      return { tipo: nomes[p.iconCategory] || "ocorrência", gravidade: p.magnitudeOfDelay || 0 };
    });
    const contagem = {};
    for (const it of itens) contagem[it.tipo] = (contagem[it.tipo] || 0) + 1;
    return { total: (data.incidents || []).length, perto_de: pos.nome || "sua localização", ocorrências: contagem };
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao consultar o trânsito." };
  }
}

async function getRoute(destino, origem, abrir) {
  if (!destino) return { erro: "Destino não informado." };
  try {
    const chegada = await geocodeAddress(destino);
    const partida = origem ? await geocodeAddress(origem) : (await obterPosicaoAtual());
    if (!partida) return { erro: "Não consegui obter a localização de partida. Diga de onde você vai sair." };
    let distancia = null, duracao = null, atraso = 0;
    if (TOMTOM_KEY) {
      try {
        const ttUrl = `https://api.tomtom.com/maps/orbis/routing/calculateRoute/${partida.lat},${partida.lon}:${chegada.lat},${chegada.lon}/json?apiVersion=2&travelMode=car&traffic=true&key=${TOMTOM_KEY}`;
        const ttResp = await fetch(ttUrl);
        if (ttResp.ok) {
          const tt = await ttResp.json();
          if (tt.routes && tt.routes.length) {
            const resumo = tt.routes[0].summary || {};
            distancia = resumo.lengthInMeters || 0;
            duracao = resumo.travelTimeInSeconds || 0;
            atraso = resumo.trafficDelayInSeconds || 0;
          }
        }
      } catch (e) { /* cai no OSRM */ }
    }
    if (!distancia || !duracao) {
      const url = `https://router.project-osrm.org/route/v1/driving/${partida.lon},${partida.lat};${chegada.lon},${chegada.lat}?overview=false`;
      const response = await fetch(url);
      if (!response.ok) throw new Error("rota " + response.status);
      const data = await response.json();
      if (!data.routes || !data.routes.length) return { erro: "Não encontrei rota por estrada até esse destino." };
      const rota = data.routes[0];
      distancia = rota.distance;
      duracao = rota.duration;
    }
    const mapa = `https://www.google.com/maps/dir/?api=1&destination=${chegada.lat},${chegada.lon}&travelmode=driving` +
      (origem ? `&origin=${partida.lat},${partida.lon}` : "");
    if (abrir) {
      try { window.open(mapa, "_blank"); } catch (e) { /* segue falando */ }
    }
    const resultado = {
      destino: chegada.nome,
      origem: partida.nome,
      distancia_km: Math.round(distancia / 100) / 10,
      duracao_min: Math.round(duracao / 60),
      abriu_gps: !!abrir,
      link_gps: mapa,
      mapa_embed: `https://maps.google.com/maps?saddr=${partida.lat},${partida.lon}&daddr=${chegada.lat},${chegada.lon}&output=embed`
    };
    if (atraso > 60) resultado.transito_min = Math.round(atraso / 60);
    return resultado;
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao calcular a rota." };
  }
}

function dominioDe(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return "web"; }
}

async function searchWeb(consulta) {
  if (!consulta) return { erro: "Busca vazia." };
  await aguardarChaves();
  if (!SERPAPI_KEY) return { erro: "Pesquisa na web ainda não configurada no Supabase." };
  try {
    const data = await chamarFuncao("busca", { q: consulta });
    if (data && data.resultados && data.resultados.length) {
      return { consulta: consulta, resultados: data.resultados };
    }
  } catch (e) { /* sem função ainda: usa a chave direta */ }
  const alvo = "https://serpapi.com/search.json?engine=google&num=5&hl=pt-BR&gl=br&q=" + encodeURIComponent(consulta) + "&api_key=" + SERPAPI_KEY;
  const caminhos = [
    alvo,
    "https://api.allorigins.win/raw?url=" + encodeURIComponent(alvo),
    "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(alvo)
  ];
  for (const caminho of caminhos) {
    try {
      const response = await fetch(caminho);
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json();
      const organic = data.organic_results || [];
      if (!organic.length) continue;
      return {
        consulta: consulta,
        resultados: organic.slice(0, 5).map(r => ({
          titulo: r.title || "",
          resumo: (r.snippet || "").replace(/\s+/g, " ").trim(),
          fonte: dominioDe(r.link || ""),
          link: r.link || ""
        }))
      };
    } catch (e) { /* tenta o próximo caminho */ }
  }
  return { erro: "Não encontrei resultados úteis nessa busca." };
}

const FACE_API_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js";
const FACE_MODELS_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/";
const PESSOAS_TABLE = "pessoas";
const FACE_LIMIAR = 0.55;

let faceApiPronta = null;
let pessoasCache = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = src;
    tag.onload = resolve;
    tag.onerror = () => reject(new Error("Falha ao carregar o módulo de visão"));
    document.head.appendChild(tag);
  });
}

function carregarFaceApi() {
  if (faceApiPronta) return faceApiPronta;
  faceApiPronta = (async () => {
    await loadScript(FACE_API_URL);
    await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODELS_URL);
    await faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODELS_URL);
    await faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODELS_URL);
    return true;
  })();
  faceApiPronta.catch(() => { faceApiPronta = null; });
  return faceApiPronta;
}

async function abrirCamera() {
  const video = document.getElementById("camera-view");
  const tentar = () => navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 } },
    audio: false
  });
  let stream = null;
  try {
    stream = await tentar();
  } catch (e) {
    const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener;
    if (plugin && plugin.requestCamera) {
      const r = await plugin.requestCamera();
      if (!r || !r.granted) throw new Error("Permissão de câmera negada.");
      stream = await tentar();
    } else {
      throw e;
    }
  }
  video.srcObject = stream;
  await video.play().catch(() => { });
  return stream;
}

function fecharCamera(stream) {
  if (stream) stream.getTracks().forEach(t => t.stop());
  const video = document.getElementById("camera-view");
  if (video) video.srcObject = null;
}

async function coletarRostos(segundos, maximo) {
  const video = document.getElementById("camera-view");
  const opcoes = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
  const descritores = [];
  const fim = Date.now() + segundos * 1000;
  while (Date.now() < fim && descritores.length < maximo) {
    try {
      const detectados = await faceapi
        .detectAllFaces(video, opcoes)
        .withFaceLandmarks()
        .withFaceDescriptors();
      for (const d of detectados) descritores.push(Array.from(d.descriptor));
    } catch (e) { /* segue tentando */ }
    await new Promise(r => setTimeout(r, 400));
  }
  return descritores;
}

async function carregarPessoas() {
  try {
    const response = await supabaseRequest(`${PESSOAS_TABLE}?select=nome,vetor&order=criado_em.asc`);
    pessoasCache = await response.json();
  } catch (e) {
    pessoasCache = null;
  }
  return pessoasCache || [];
}

function distanciaVetorial(a, b) {
  let soma = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    soma += d * d;
  }
  return Math.sqrt(soma);
}

async function aprenderPessoa(nome) {
  if (!nome) return { erro: "Nome não informado. Diga, por exemplo: aprenda essa pessoa como Roseane." };
  try {
    setStatus("Olhando… mantenha o rosto visível.", "listening");
    await carregarFaceApi();
    const stream = await abrirCamera();
    const descritores = await coletarRostos(6, 10);
    fecharCamera(stream);
    if (descritores.length < 3) {
      return { erro: "Não consegui ver o rosto direito. Aproxime o rosto da câmera com boa luz e repita." };
    }
    const vetor = new Array(128).fill(0);
    for (const d of descritores) {
      for (let i = 0; i < 128; i++) vetor[i] += d[i] / descritores.length;
    }
    await supabaseRequest(PESSOAS_TABLE, {
      method: "POST",
      headers: { "Prefer": "return=minimal" },
      body: JSON.stringify({ nome: nome, vetor: vetor })
    });
    pessoasCache = null;
    return { ok: true, nome: nome, amostras: descritores.length };
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao olhar pela câmera." };
  }
}

async function verPessoas() {
  try {
    setStatus("Olhando…", "listening");
    await carregarFaceApi();
    const conhecidas = await carregarPessoas();
    const stream = await abrirCamera();
    const descritores = await coletarRostos(4, 6);
    fecharCamera(stream);
    if (!descritores.length) {
      return { aviso: "Nenhum rosto visível agora." };
    }
    const vistos = [];
    for (const d of descritores) {
      let nome = null;
      let melhor = FACE_LIMIAR;
      for (const p of conhecidas) {
        const dist = distanciaVetorial(d, p.vetor || []);
        if (dist < melhor) {
          melhor = dist;
          nome = p.nome;
        }
      }
      vistos.push(nome || "alguém que não conheço");
    }
    return { pessoas: vistos, conhecidas_cadastradas: conhecidas.length };
  } catch (e) {
    return { erro: (e && e.message) || "Falha ao olhar pela câmera." };
  }
}

let agendaCache = null;
let agendaAtualizadaEm = 0;

async function carregarAgenda(forcar) {
  if (!forcar && agendaCache && Date.now() - agendaAtualizadaEm < 60000) return agendaCache;
  try {
    const response = await supabaseRequest(`${AGENDA_TABLE}?select=id,descricao,quando,avisado_30,avisado_0&order=quando.asc`);
    agendaCache = await response.json();
    agendaAtualizadaEm = Date.now();
  } catch (e) { /* mantém o cache anterior */ }
  return agendaCache || [];
}

async function marcarAviso(id, campo) {
  try {
    await supabaseRequest(`${AGENDA_TABLE}?id=eq.${id}`, {
      method: "PATCH",
      headers: { "Prefer": "return=minimal" },
      body: JSON.stringify({ [campo]: true })
    });
  } catch (e) { /* tenta de novo no próximo ciclo */ }
}

function formatarQuando(quando) {
  const d = new Date(quando);
  if (Number.isNaN(d.getTime())) return "";
  const dias = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
  const hoje = new Date();
  const amanha = new Date(hoje.getTime() + 86400000);
  const mesmoDia = (a, b) => a.toDateString() === b.toDateString();
  const dia = mesmoDia(d, hoje) ? "hoje" : (mesmoDia(d, amanha) ? "amanhã" : dias[d.getDay()]);
  return `${dia} às ${d.toLocaleTimeString("pt-BR", { hour: "numeric", minute: "2-digit" })}`;
}

function pluginAvisos() {
  const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NotificationListener;
  return (plugin && plugin.agendarAviso) ? plugin : null;
}

function agendarAlarmes(item) {
  const plugin = pluginAvisos();
  if (!plugin) return;
  const quando = new Date(item.quando).getTime();
  if (Number.isNaN(quando)) return;
  if (!item.avisado_30) {
    const t30 = quando - 30 * 60000;
    if (t30 > Date.now()) {
      plugin.agendarAviso({ id: item.id * 10 + 3, quando: t30, titulo: "Alfi — Lembrete", texto: item.descricao + " — falta meia hora" });
    }
  }
  if (!item.avisado_0 && quando > Date.now()) {
    plugin.agendarAviso({ id: item.id * 10 + 7, quando: quando, titulo: "Alfi — Hora de", texto: item.descricao });
  }
}

function cancelarAlarmes(item) {
  const plugin = pluginAvisos();
  if (!plugin) return;
  plugin.cancelarAviso({ id: item.id * 10 + 3 });
  plugin.cancelarAviso({ id: item.id * 10 + 7 });
}

async function sincronizarAlarmes() {
  const itens = await carregarAgenda(false);
  for (const item of itens) {
    const quando = new Date(item.quando).getTime();
    if (Number.isNaN(quando) || quando + 30 * 60000 < Date.now() || modoFoco) {
      cancelarAlarmes(item);
      continue;
    }
    agendarAlarmes(item);
  }
}

async function anotarCompromisso(descricao, dataHora) {
  if (!descricao || !dataHora) return { erro: "Preciso do compromisso e do dia com horário." };
  const quando = new Date(dataHora);
  if (Number.isNaN(quando.getTime())) return { erro: "Não entendi o dia e o horário." };
  try {
    const response = await supabaseRequest(AGENDA_TABLE, {
      method: "POST",
      headers: { "Prefer": "return=representation" },
      body: JSON.stringify({ descricao: descricao, quando: dataHora })
    });
    const itens = await response.json();
    agendaCache = null;
    if (itens && itens[0]) agendarAlarmes(itens[0]);
    return { ok: true, descricao: descricao, quando: formatarQuando(dataHora) };
  } catch (e) {
    return { erro: "Não consegui anotar na agenda agora." };
  }
}

async function listarCompromissos() {
  const itens = (await carregarAgenda(true))
    .filter(i => new Date(i.quando).getTime() >= Date.now() - 30 * 60000);
  if (!itens.length) return { aviso: "Nenhum compromisso marcado." };
  return { compromissos: itens.slice(0, 8).map(i => ({ descricao: i.descricao, quando: formatarQuando(i.quando) })) };
}

async function cancelarCompromisso(consulta) {
  if (!consulta) return { erro: "Diga qual compromisso cancelar, ou todos." };
  const itens = await carregarAgenda(true);
  const alvo = (consulta === "todos" || consulta === "tudo")
    ? itens
    : itens.filter(i => (i.descricao || "").toLowerCase().includes(consulta.toLowerCase()));
  if (!alvo.length) return { aviso: "Não encontrei esse compromisso na agenda." };
  try {
    for (const item of alvo) {
      await supabaseRequest(`${AGENDA_TABLE}?id=eq.${item.id}`, { method: "DELETE", headers: { "Prefer": "return=minimal" } });
    }
    agendaCache = null;
    return { ok: true, removidos: alvo.length, nomes: alvo.map(i => i.descricao) };
  } catch (e) {
    return { erro: "Não consegui cancelar agora." };
  }
}

async function verificarAgenda() {
  if (modoFoco) return;
  const itens = await carregarAgenda(false);
  const agora = Date.now();
  for (const item of itens) {
    const quando = new Date(item.quando).getTime();
    if (Number.isNaN(quando)) continue;
    if (!item.avisado_30 && quando - agora <= 30 * 60000 && agora < quando) {
      await marcarAviso(item.id, "avisado_30");
      item.avisado_30 = true;
      cancelarAlarmes(item);
      escutaAtiva = true;
      await speak(`Senhor, lembrete: ${item.descricao}, ${formatarQuando(item.quando)}. Falta meia hora.`);
    }
    if (!item.avisado_0 && agora >= quando && agora - quando < 30 * 60000) {
      await marcarAviso(item.id, "avisado_0");
      item.avisado_0 = true;
      cancelarAlarmes(item);
      escutaAtiva = true;
      await speak(`Senhor, é hora de: ${item.descricao}.`);
    }
  }
}

setInterval(verificarAgenda, 30000);
setTimeout(sincronizarAlarmes, 3000);

function cleanReply(text) {
  let t = text.replace(/\s*\((?:note|nota|observa[çc][ãa]o|obs\.?)[^)\n]*\)/gi, "");
  t = t.replace(/^\s*(?:note|nota|observa[çc][ãa]o)\s*:.*$/gim, "");
  t = t.replace(/([.!?…])[.!?…]+/g, "$1");
  t = t.replace(/([.!?…])(?=[\p{L}])/gu, "$1 ");
  const sentences = t.replace(/([.!?…])\s+/g, "$1\u0001").split("\u0001");
  const seen = new Set();
  const unique = [];
  for (const s of sentences) {
    const key = s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s.trim());
  }
  return unique.join(" ").trim();
}

function normalizeForSpeech(text) {
  return text
    .replace(/(\d+)\s*[º°]\s*C\b/gi, "$1 graus")
    .replace(/\s*[º°]\s*C\b/gi, " graus")
    .replace(/(\d{1,2})\s*h\s*(\d{2})\b/gi, "$1 horas e $2")
    .replace(/(\d{1,2})\s*h\b/gi, "$1 horas")
    .replace(/(\d+)\s*km\/h\b/gi, "$1 quilômetros por hora")
    .replace(/\bkm\/h\b/gi, "quilômetros por hora")
    .replace(/(\d+)\s*mm\b/gi, "$1 milímetros")
    .replace(/\bmm\b/gi, "milímetros")
    .replace(/(\d+)\s*km\b/gi, "$1 quilômetros")
    .replace(/(\d+)\s*min\b/gi, "$1 minutos")
    .replace(/(\d+)\s*m²/g, "$1 metros quadrados")
    .replace(/(\d+)\s*%/g, "$1 por cento");
}

function splitIntoChunks(text) {
  const clean = text.replace(/[*_`#>]/g, "").trim();
  if (clean.length <= MAX_CHUNK) return [clean];
  const sentences = clean.replace(/([.!?…])\s+/g, "$1\u0001").split("\u0001");
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + " " + sentence).trim().length > MAX_CHUNK && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = (current + " " + sentence).trim();
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

async function speak(text) {
  if (!text || !text.trim()) return;
  const session = ++speakSession;
  await aguardarChaves();
  const chunks = splitIntoChunks(normalizeForSpeech(text));
  orb.classList.remove("thinking");
  orb.classList.add("speaking");
  setStatus("Falando…", "speaking");

  for (const chunk of chunks) {
    if (session !== speakSession) return;
    const ok = await speakWithSpeechify(chunk, session);
    if (!ok && session === speakSession) {
      await speakWithBrowser(chunk, session, true);
    }
    if (session !== speakSession) return;
  }

  if (session === speakSession) {
    orb.classList.remove("speaking");
    setStatus("Ao seu dispor.", "idle");
  }
}

async function speakWithSpeechify(text, session) {
  if (!speechifyVoiceId) await discoverSpeechifyVoice();
  const models = [...SPEECHIFY_MODELS, speechifyModel].filter((m, i, arr) => m && arr.indexOf(m) === i);
  try {
    const respostaFuncao = await chamarFuncao("voz", {
      input: text,
      voice_id: speechifyVoiceId,
      model: speechifyModel
    }, "audio");
    const blob = await respostaFuncao.blob();
    return await playBlob(blob, session);
  } catch (e) { /* sem função ainda: usa as chaves diretas */ }
  try {
    for (let offset = 0; offset < SPEECHIFY_API_KEYS.length; offset++) {
      const keyIndex = (speechifyKeyIndex + offset) % SPEECHIFY_API_KEYS.length;
      const apiKey = SPEECHIFY_API_KEYS[keyIndex];
      for (const model of models) {
        const response = await fetch(SPEECHIFY_URL, {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + apiKey,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg"
          },
          body: JSON.stringify({
            input: text,
            voice_id: speechifyVoiceId,
            model: model
          })
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 402 || response.status === 429) break;
          continue;
        }
        speechifyKeyIndex = keyIndex;
        localStorage.setItem("edi-speechify-key", String(keyIndex));
        speechifyModel = model;
        localStorage.setItem("edi-speechify-model", model);
        const blob = await response.blob();
        return await playBlob(blob, session);
      }
    }
    return false;
  } catch (e) {
    return false;
  }
}

function playBlob(blob, session) {
  return new Promise((resolve) => {
    const player = new Audio(URL.createObjectURL(blob));
    audioPlayer = player;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      player.onended = null;
      player.onerror = null;
      resolve(ok);
    };
    player.onended = () => finish(true);
    player.onerror = () => finish(false);
    if (session !== speakSession) return resolve(false);
    player.play().catch(() => finish(false));
  });
}

function speakWithBrowser(text, session, isFallback = false, gender = "M") {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve(true);
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "pt-BR";
    utterance.rate = isFallback ? 1.05 : 1.02;
    utterance.pitch = gender === "M" ? 0.7 : 1;
    const voices = window.speechSynthesis.getVoices();
    const ptVoices = voices.filter(v => v.lang && v.lang.toLowerCase().replace("_", "-").startsWith("pt-br")
      || (v.lang && v.lang.toLowerCase().startsWith("pt")));
    const matchGender = gender === "M" ? /caio|antonio|thiago|ricardo|homer|daniel|felipe|fabio|male|masculin/i : /natural|neural|francisca|luciana|maria|camila|female|feminin/i;
    const natural = ptVoices.find(v => /natural/i.test(v.name) && matchGender.test(v.name))
      || ptVoices.find(v => matchGender.test(v.name))
      || ptVoices.find(v => /natural|neural|google/i.test(v.name))
      || ptVoices[0];
    if (natural) utterance.voice = natural;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(true);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  });
}

function setStatus(text, state) {
  statusEl.textContent = text;
  orb.classList.remove("listening", "thinking", "speaking");
  if (state && state !== "idle") orb.classList.add(state);
}

function addMessage(kind, text) {
  if (kind === "error") {
    mostrarPainel("Atenção", [{ texto: text }]);
  }
  const div = document.createElement("div");
  div.className = "msg " + kind;
  if (kind === "user" || kind === "edi") {
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = kind === "user" ? "Você" : "Alfi";
    div.appendChild(who);
  }
  div.appendChild(document.createTextNode(text));
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => {};
  window.speechSynthesis.getVoices();
}

addMessage("hint", `Alfi ${APP_VERSION} — carregado.`);
