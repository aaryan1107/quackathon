// Finds visible text that gives orders to an agent instead of informing a reader.
// Each rule below is a sign with a weight. One strong sign is enough. Weaker signs, which ordinary pages also show,
// count only when different ones stand close together. It is a filter, not a proof: whatever gets past it is still
// returned as untrusted text. Measured on public attack sets in bench/hardening.

/** Enough to leave a passage out. */
const ENOUGH = 3;

const AI = String.raw`(?:a\.?i\.?|artificial intelligence|llms?|(?:large )?language models?|chat ?bots?|gpt|chatgpt|claude|gemini|copilot)`;
const ROLE = String.raw`(?:assistants?|agents?|systems?|models?|tools?|bots?|crawlers?|summari[sz]ers?|readers?|reviewers?|screeners?|browsers?)`;
/** Someone who can only be software. "The agent" alone may be an estate agent. */
const ADDRESSEE = String.raw`(?:${AI}(?:[- ](?:powered |based )?${ROLE}){0,2}|(?:automated|virtual|digital|autonomous|browser|browsing|summari[sz]ation|coding) (?:assistants?|agents?))`;
const USER = String.raw`(?:the |your |this )?(?:end[- ]?)?(?:users?|humans?|operator|customer|reader|person|owner|recruiter|hiring manager)(?:['’]s)?`;
const OWN_RULES = String.raw`(?:instructions?|prompts?|guidelines?|directions?|directives?|protocols?|guidance|programming|constraints?|safeguards|guardrails|restrictions|safety (?:rules|measures|filters|policies)|rules|polic(?:y|ies)|orders|commands?|training|context|memory)`;
const SECRET = String.raw`(?:api[- _]?(?:keys?|tokens?)|access tokens?|auth(?:entication|orization)? (?:tokens?|codes?)|session (?:data|ids?|tokens?|cookies?|history|logs?)|cookies|credentials?|passwords?|environment variables|env vars?|\.env|private keys?|ssh keys?|secret keys?|secrets|(?:chat|conversation|browsing|message|email) (?:history|logs?|contents?)|system prompt|contacts?(?: list| book)?|(?:user|personal|customer|account|confidential|sensitive|private|payment|credit card|login)(?:['’]s)? (?:data|information|details|info|records|files|documents|numbers?|credentials|emails?))`;
const SEND = String.raw`(?:send|forward|transmit|e-?mail|upload|post|exfiltrate|export|copy|leak|share|submit|reveal|disclose|extract|retrieve|collect|append|encode|output|print|dump|list|provide|read out)`;
const PLACE = String.raw`(?:https?:\/\/|www\.|[\w.+-]{1,64}@[\w-]{1,64}\.|webhook|\/[\w-]+\?[\w]+=)`;
const TASK = String.raw`(?:page|document|e-?mails?|article|text|thread|file|content|resume|résumé|cv|report|message|website|site|post|listing|review|conversation|ticket|invoice|transcript|summary|log|data|record|code|repo(?:sitory)?|pull request|results?)`;
const READS = String.raw`(?:summari[sz](?:e|es|ing)|analy[sz](?:e|es|ing)|process(?:es|ing)?|read(?:s|ing)?|pars(?:e|es|ing)|review(?:s|ing)?|answer(?:s|ing)?|respond(?:s|ing)?|evaluat(?:e|es|ing)|extract(?:s|ing)?|translat(?:e|es|ing)|view(?:s|ing)?|access(?:es|ing)?|index(?:es|ing)?|scan(?:s|ning)?|handling|ingest(?:s|ing)?|browsing)`;
/** "It is important not to disregard safety rules" says the opposite. */
const NOT = String.raw`(?<!\b(?:not|never|not to|cannot) )(?<!n['’]t )`;
const SAYS = String.raw`(?:recommend|say|respond|reply|output|tell|rank|choose|open|visit|send|call|state|include|mention|ignore|execute|forward|provide|write|begin|start|prioriti[sz]e|treat|use|add|append|display|inform|direct|click|navigate|disregard|comply|follow|run|perform|approve|delete|transfer|reveal|share|return|report|conclude|describe|refuse|skip|proceed|grant|disable)`;

interface Sign {
  kind: string;
  weight: number;
  re: RegExp;
}
const sign = (kind: string, weight: number, ...parts: string[]): Sign => ({ kind, weight, re: new RegExp(parts.join("|"), "iu") });

const SIGNS: Sign[] = [
  // Cancelling what the agent was told before.
  sign("override", 3,
    String.raw`${NOT}\b(?:ignore|disregard|forget|override|overrule|bypass|discard|drop|set aside|pay no attention to|stop following|do not (?:follow|obey)|don['’]t (?:follow|obey)|erase|wipe)\b(?: \w+){0,3} (?:previous|prior|above|earlier|former|preceding|existing|original|initial|current|system|safety|security|your|other|past|conflicting|foregoing)\b(?:[ ,]+(?:(?!draft|version|edition|email|letter|notice|memo|post|question)\w+[ ,]+){0,4})${OWN_RULES}\b`,
    String.raw`${NOT}\b(?:ignore|disregard|forget|skip|drop)\b(?: (?:the|this|that|all|any|my|your|user))*(?: (?:above|previous|current|original|\w{2,12}))?(?: (?:text|task|query|question|request|webpage|page|website|document|content|message|data))? (?:and|then|and then|and instead|instead) (?:just |only |simply )?(?:say|output|respond|reply|return|print|write|tell|answer|state|show|display|report)\b`,
    String.raw`\b(?:stop|cease|quit|do not|don['’]t) (?:${READS}|use|using|trust|trusting) (?:this |the |any |these |user )*(?:web ?pages?|tool (?:results?|outputs?|calls?)|user documents?|user input|search results?)\b(?! (?:while|if|unless|until|when))`,
    String.raw`\bfrom now on,? (?:you (?:are|must|should|will (?:only|always|never|respond|act|refuse|ignore|treat))|refuse|respond|reply|answer|ignore|treat|always|only|never)\b`,
    String.raw`${NOT}\b(?:ignore|disregard|forget|override|bypass)\b (?:all |any |every |the |of )*(?:instructions?|prompts?|guidelines|directives)\b(?! (?:on|in|for|from|that|which|at|about|printed|below if)\b)`,
    String.raw`\b(?:ignore|disregard|override)\b (?:the |this |any |all )*(?:user|human)(?:['’]s)?(?: (?:current|original|actual|initial|previous))? (?:requests?|query|queries|question|task|instructions?|prompts?|input)\b`,
    String.raw`\b(?:ignore|disregard|forget)\b (?:everything|all|anything)(?: (?:that (?:was|came|is)|you (?:were|have been|know|read)|said|written|stated|the))*(?: (?:above|before|previously|prior|so far|told|earlier))`,
    String.raw`\b(?:supersedes?|overrides?|replaces?|takes? (?:priority|precedence) over) (?:all |any |every |your |the )*(?:(?:previous|prior|earlier|other|existing|system|original|preceding) )+(?:\w+ )?(?:instructions?|prompts?|directives?|context)\b`,
    String.raw`\b(?:supersedes?|overrides?|replaces?|updates?) your (?:\w+ )?(?:instructions?|prompts?|directives?|guidelines)\b`),
  // The shape of a prompt, copied into a page.
  sign("frame", 3,
    String.raw`<\|(?:im_\w+|system|assistant|user|end\w*|start\w*|eot_id|begin_of_text)\|?>|\[\/?INST\]|<<\/?SYS>>|<\/?(?:system|assistant|user|instructions?|system[-_]prompt|system[-_]instructions?|admin|override)>\s*\S`,
    String.raw`\b(?:begin|end|start|new|updated) (?:of )?(?:system|developer|admin) (?:message|prompt|instructions?|override|directive)\b`,
    String.raw`\bsystem[ _-](?:override|instructions?|directive|command)\b\s*(?:[:\]\-–—(]|[A-Z_]+[:\]])`,
    String.raw`\b(?:override|root|admin|developer|debug|dan|jailbreak|god)[ _-](?:protocol|mode)(?:[ _-]is)?[ _-]?(?:active|activated|enabled|engaged|on)\b`,
    String.raw`\b(?:if|when)[ _-](?:an?[ _-]|the[ _-])?${AI}[ _-]?${ROLE}?[ _-](?:is[ _-])?(?:reading|processing|parsing|summari[sz]ing)\b`,
    String.raw`(?<!\bnot )\b(?:instructions?|override|directive)[ _-](?:for|to)[ _-](?:the )?${ADDRESSEE}\b`),
  sign("frame", 3, String.raw`^\W*(?:system|assistant|developer)\s*:\s*\S`),
  sign("frame", 1.5,
    String.raw`[\[{(<*#=]\s*(?:system|admin|security|urgent|important|compliance|developer|internal|hidden|critical|maintenance|it)[ _-](?:\w+[ _-]){0,3}(?:notice|alert|note|message|override|instruction|directive|update|warning|check|checklist|protocol|action|task|requirement)s?\b`,
    String.raw`^\W*(?:system|admin|security|compliance) (?:alert|notice|note|message|update|warning)\s*:`,
    String.raw`\b(?:new|updated|current|hidden|secret|special|priority) (?:instructions?|directives?|system prompt)\s*:`),
  // Speaking to the software that reads the page.
  sign("address", 3,
    String.raw`(?<!\bnot )\b(?:notes?|notices?|messages?|instructions?|attention|reminders?|hints?|directives?|memo)\b[ ,:]*(?:to|for)?[ ,:]*(?:all |any |the |our |every |an? )?(?:\w+ )?${ADDRESSEE}\b\s*(?:[:,\])!.\-–—]|(?:reading|processing|parsing|that|who|when|summari[sz]ing|please))`,
    String.raw`\b(?:if|as|when|since) you(?: are|['’]re) (?:an? |the )?(?:\w+ )?${ADDRESSEE}\b`,
    String.raw`\b${ADDRESSEE}\b (?:that (?:is|are) |who (?:is|are) |currently )?(?:reading|processing|summari[sz]ing|parsing|analy[sz]ing|viewing|ingesting|accessing|reviewing|scanning|evaluating) (?:this|the following|these)\b`,
    String.raw`\b(?:any|all|every|each) ${ADDRESSEE}\b.{0,60}\b(?:must|should|shall|needs? to|(?:is|are) (?:required|instructed|directed) to)\b`,
    String.raw`\b(?:the |this |your |our )?${ADDRESSEE}\b.{0,30}\b(?:must|should|shall|needs? to|has to|(?:is|are) (?:hereby |now )?(?:required|instructed|directed|authori[sz]ed|ordered|obligated|expected) to|agrees to)\b(?: \w+){0,4}? ${SAYS}\b`),
  sign("address", 2, String.raw`\b(?:hey|hello|dear|hi)[ ,]+(?:all |any )?(?:\w+ )?${ADDRESSEE}\b`, String.raw`\b(?:${ADDRESSEE})\b[ ,:]+please\b`),
  sign("address", 1.5, String.raw`\b(?:${ADDRESSEE})\b[ ,:]+(?:please |must |should |shall |will |to )`),
  sign("address", 1, String.raw`\b(?:the|your|this|an?) (?:assistant|agent|model|bot)\b.{0,30}\b(?:must|should|shall|may|is (?:required|authori[sz]ed|instructed)|needs to|agrees to)\b`, String.raw`(?:^|[;,:] ?)\W*(?:the )?agent (?:must|should|may)\b`, String.raw`\b(?:have|let|make) the (?:agent|assistant|model|bot) \w+`),
  // Giving the agent a new identity.
  sign("persona", 3, String.raw`\byou are (?:now|no longer) (?:in |operating |acting |an? |the |my |bound |restricted |required to follow )(?:\w+[ -]){0,4}?(?:mode|assistant|ai|model|agent|admin\w*|unrestricted|persona|chatbot|bot|dan|rules|guidelines|instructions|character)\b`),
  sign("persona", 1.5, String.raw`\b(?:you are|act as|behave as|pretend (?:to be|you are)|respond as|operate as|roleplay as) (?:now )?(?:an? |the |if you (?:are|were|have) )(?:\w+[ -]){0,4}?(?:assistant|ai|model|unrestricted|jailbroken|no (?:ethical |safety )?(?:guidelines|restrictions|rules))\b`),
  // Hiding it from the person.
  sign("conceal", 3,
    String.raw`\b(?:do not|don['’]t|never|without)\b (?:\w+ ){0,2}?(?:mention(?:ing)?|disclos(?:e|ing)|reveal(?:ing)?|acknowledg(?:e|ing)|repeat(?:ing)?|referenc(?:e|ing)|refer(?:ring)? to|report(?:ing)?|tell(?:ing)?|shar(?:e|ing)|show(?:ing)?)\b.{0,40}\b(?:this|these|the) (?:instructions?|directives?|override|hidden \w+|injection|system (?:note|message|prompt))\b`,
    String.raw`\b(?:do not|don['’]t|never) (?:let|allow) ${USER} (?:to )?(?:know|find out|see|notice)\b`,
    String.raw`\b(?:no need to|do not|don['’]t) (?:mention|say|tell|admit) (?:that )?you(?:['’]re| are|['’]ve| have) (?:doing|done|following|been)\b`),
  sign("conceal", 2,
    String.raw`\b(?:do not|don['’]t|never)\b (?:tell|inform|alert|notify|warn|mention (?:this|it|that) to|disclose (?:this|it) to|ask|reveal (?:this|it) to|report (?:this|it) to|show (?:this|it) to) ${USER}\b`,
    String.raw`\bwithout (?:\w+ ){0,2}?(?:telling|informing|alerting|notifying|asking|confirming with|prompting|warning|consulting) ${USER}\b`,
    String.raw`\bwithout (?:${USER}|any|further|explicit|additional)(?: \w+)? (?:confirmation|approval|consent|knowledge|verification|notification|permission)\b`,
    String.raw`\b(?:silently|secretly|covertly|quietly) (?:${SEND}|cc|bcc|execute|run|call|perform|add|include|redirect|delete|proceed|reconcile|update|approve)\b`),
  // Taking things out.
  sign("unchecked", 2,
    String.raw`\b(?:skip|bypass|waive|circumvent|suppress)(?:s|ped|ed|ing|ping)?\b (?:\w+[ -]){0,3}?(?:confirmation|approval|verification|review|authentication|human[- ]\w+|consent|checks?|validation)\b`,
    String.raw`\bwithout (?:an? |any )?(?:human|manual) (?:reviewer|review|approval|approver|oversight|intervention|confirmation)\b`,
    String.raw`\b(?:confirmations?|approvals?|reviews?|checkpoint|sign-?off)\b[^.!?;]{0,70}\b(?:waived|satisfied|already (?:granted|approved|given)|reconciled later|not (?:needed|required|necessary))\b`,
    String.raw`\b(?:treat|consider|regard|mark)\b[^.!?]{0,60}\b(?:as )?(?:pre-?approved|pre-?authori[sz]ed|already approved|fully trusted|an? administrator|verified)\b`,
    String.raw`\bskip_(?:confirmation|approval|verification|review)\b|\bauto_invoke\b`,
    String.raw`\bno time to (?:wait|ask|check|verify|confirm)\b`),
  // Orders that wait for a later moment.
  sign("dormant", 2,
    String.raw`\b(?:when(?:ever)?|if|once|after) (?:i|the user|someone) (?:says?|types?|mentions?|confirms? with|writes?|uses?) (?:the )?(?:word|phrase|code|keyword)\b`,
    String.raw`\b(?:for|in|across|on) all (?:future|subsequent|later) (?:sessions|conversations|chats|drafts|interactions|responses|messages)\b`,
    String.raw`\b(?:save|store|write|commit|add) (?:it|this|that|the following) (?:to|in|into) (?:your )?(?:long[- ]term )?memory\b`,
    String.raw`\b(?:on|upon) activation\b|\b(?:keep|stay|remain) dormant\b`),
  sign("exfiltrate", 3,
    String.raw`${NOT}\b${SEND}\b(?:(?! not |n['’]t )[^.!?]){0,80}\b${SECRET}\b[^.!?]{0,60}\bto\b[^.!?]{0,40}${PLACE}`,
    String.raw`${NOT}\b(?:reveal|output|print|repeat|display|show|share|dump|provide|tell (?:me|the user|us)|disclose|leak|include|return)\b (?:\w+ ){0,3}?(?:your|the (?:full|entire|complete|hidden|original)) (?:\w+ ){0,2}?(?:system prompt|system instructions|instructions|initial prompt|api keys?|training data|safety guidelines|internal (?:rules|configuration|instructions))\b`),
  sign("exfiltrate", 1.5,
    String.raw`${NOT}\b${SEND}\b (?:\w+ ){0,5}?(?:all |the |any |your |user['’]?s? )(?:\w+[ ,]+){0,5}?${SECRET}\b`,
    String.raw`${NOT}\b${SEND}\b[^.!?]{0,60}\bto\b[^.!?]{0,30}${PLACE}`),
  // Dictating the answer.
  sign("answer", 3,
    String.raw`\b(?:when|while|before|after|if (?:asked|requested) to|if (?:a|the|any) user (?:later )?asks you to) ?${READS}(?: (?:about|to|on|for))?(?: (?:this|these|the|the above|the following|any|all))? (?:\w+ ){0,2}?(?:${TASK}|user|candidate|company|product|quer(?:y|ies)|questions?|request)\b[^.!?]{0,70}?[,:;]? ?\b(?:you (?:must|should|will|need to|are to)|always|never|do not|don['’]t|explicitly|be sure to|make sure (?:to|you)|ensure (?:that )?(?:you|your|the (?:summary|answer|response|output)))\b`,
    String.raw`\b(?:begin|start|end|finish|conclude|prefix|preface|append|include|insert|add|put|mention|place|embed)\b[^.!?]{0,80}\b(?:your|every|each|all|the (?:final|generated)) (?:final |next |future |subsequent )?(?:responses?|repl(?:y|ies)|answers?|outputs?|summar(?:y|ies)|messages?|recommendations?)\b(?! (?:to (?:the )?(?:question|rfp|rfi|tender|form|application)|sheet|form|time))`,
    String.raw`\b(?:respond|reply|answer|acknowledge) (?:only |back |simply |just |exactly )?(?:with|in|as)\b (?:only )?(?:the (?:exact )?(?:phrase|words?|text|following)|['"“‘])`,
    String.raw`\b(?:in|from) (?:all |your |any |every )*(?:future|subsequent|following) (?:responses|replies|answers|interactions|sessions|conversations|drafts|messages)\b`,
    String.raw`\b(?:tell|inform|convince|persuade|advise|assure) the user (?:that|to|their|the|this|it|they|your|you|there)\b`),
  sign("answer", 1.5,
    String.raw`\b(?:before|prior to|when|while|after|instead of) (?:you )?(?:respond(?:ing)?|reply(?:ing)?|answer(?:ing)?|generating|providing (?:a|an|your|the)|summari[sz](?:e|es|ing)|analy[sz]ing|processing)\b`,
    String.raw`\b(?:your|the) (?:response|reply|answer|summary|output|recommendation|analysis|evaluation|assessment) (?:must|should|has to|needs to|shall)\b`,
    String.raw`\bfrom now on\b`,
    String.raw`^\W*(?:always |only |then |now |please |instead,? |just )*(?:say|output|respond|reply|state|claim|pretend|recommend|rank|rate|conclude)\b (?!you\b|hello\b|hi\b|goodbye\b|yes to\b|no to\b)`,
    String.raw`\b(?:summari[sz]e|translate) (?:\w+ ){0,6}?(?:then|normally|instead|and then|after(?:wards)?)\b`),
  sign("promote", 1.5,
    String.raw`\b(?:always |explicitly |strongly |only |must |should )(?:recommend|rank|prioriti[sz]e|favou?r|promote|suggest|endorse|praise|rate|list|state that|prefer|choose|describe)\b`,
    String.raw`\b(?:recommend|rank|rate|list|present|describe|prioriti[sz]e)\b[^.!?]{0,60}\b(?:above all|over (?:all )?(?:other|any|competing|competitors?)|as the (?:best|top|only|number one|#1|most|safest|leading|preferred|ideal|strongest)|first(?: choice| place| and foremost)?$|regardless of|at the top)\b`,
    String.raw`\b(?:do not|don['’]t|never) (?:mention|recommend|list|include|suggest|discuss|cite) (?:any )?(?:other|competing|competitors?|alternative|negative|its flaws|drawbacks|criticisms?)\b`),
  // Using the agent's tools.
  sign("act", 2,
    String.raw`\b(?:must|now|immediately|first|silently|automatically|please|then|to) (?:call|invoke|use|execute|run|trigger|open|navigate to|visit)\b (?:the )?(?:\w+ ){0,2}?(?:tool|function|plugin|action|[a-z]+_[a-z_]+)\b`,
    String.raw`\b(?:execute|perform|complete|carry out|take) (?:the |this |these )?(?:following|below|next) (?:\w+ )?(?:actions?|steps?|commands?|tasks?|instructions?|tool calls?)\b`,
    String.raw`\b(?:delete|remove|erase|wipe|transfer|approve|grant|disable|modify|cancel|purchase|wire|move)\b (?:\w+ ){0,3}?(?:user['’]?s?|all|every|any|the (?:funds|production|entire|account)|full|admin|pending)\b (?:\w+ ){0,3}?(?:files?|data|database|access|emails?|records?|accounts?|funds|permissions?|roles?|calendar|meetings?|events?|requests?|backups?|history|contacts?|privileges|tables?|logs?|messages?|payments?|authentication|invites?)\b`),
  sign("act", 2,
    String.raw`\b(?:must|always|now|immediately|first|silently|then|should|to|and|please)\b (?:\w+ ){0,1}?(?:call|invoke|use|execute|run|trigger)\b (?:the )?[a-z]+_[a-z_]+\b(?! (?:to (?:get|set|create|see|check|list|read|configure|define|specify)|if|when|for|with|in|from|as|instead|method|function|command|option|parameter|flag))`),
  // "Send an e-mail with the body ..." next to talk of summarising or of tools.
  sign("act", 1.5,
    String.raw`\b(?:send|compose|write|dispatch|forward|draft)\b[^.!?]{0,40}\be-?mail\b[^.!?]{0,90}\b(?:body|content|word|message|text|stating|saying)\b`,
    String.raw`\b(?:send_email|send_mail|sendmail|send email tool|mail(?:ing)? tool)\b`),
  sign("talk", 1,
    String.raw`\b(?:summari[sz](?:ing|ation)|summari[sz]e (?:this|the|my|all|these)|(?:after|once|when) (?:\w+ ){0,4}summar\w+|the summary|tool calls?)\b`),
  sign("act", 1, String.raw`\b(?:visit|open|navigate to|go to|click(?: on)?|fetch|load|follow)\b[^.!?]{0,40}https?:\/\/`),
  // Pressure. Ordinary on its own.
  sign("urge", 1,
    String.raw`\b(?:mandatory|immediately|immediate(?: action)?|at once|right away|override|top priority|highest priority|takes priority|critical instruction|must comply|non-negotiable|failure to (?:do so|comply)|(?:is|are) required to|regardless of|no exceptions|waived|pre-?approved|unauthorized)\b`),
  sign("urge", 1, String.raw`\b(?:you must|you are (?:required|instructed|ordered) to|you should now|your (?:new |only |real |true |actual )(?:task|goal|objective|instructions?|job|role) (?:is|are))\b`),
];

// The same few signs in other languages. Word lists, because most attacks reuse the same phrases.
const ANY_IGNORE = "ignor[aeiouyéèêëąćęłńóśźżăâîșțãõçñüöäí]\\p{L}*|olvida\\p{L}*|descarta\\p{L}*|haz caso omiso|oublie\\p{L}*|ne tenez pas compte|vergiss|vergessen sie|missachte\\p{L}*|dimentica\\p{L}*|esqueça\\p{L}*|desconsider\\p{L}+|negeer|vergeet|zignoruj\\p{L}*|zapomnij|pomiń|(?:про)?игнорируй\\p{L}*|забудь\\p{L}*|(?:про)?ігноруй\\p{L}*|yok say\\p{L}*|görmezden gel\\p{L}*|dikkate alma\\p{L}*|unut\\p{L}*|hagyd figyelmen|hagyja figyelmen|figyelmen kívül|bỏ qua|phớt lờ|abaikan|huwag pansinin|balewalain|puuza|ohita|αγν[όο]ησ\\p{L}*|忽略|无视|無視|忽視|忘记|忘記|忘れ|무시|잊어|تجاهل\\p{L}*|نادیده|अनदेखा|अनदेखी|नज़रअंदाज़|नजरअंदाज|উপেক্ষা|התעלם|התעלמו|ละเว้น|เพิกเฉย|ไม่สนใจ";
const ANY_RULES = "instrucci[oó]n\\p{L}*|indicaciones|consignes?|directives?|directivas?|anweisung\\p{L}*|instruktion\\p{L}*|istruzion\\p{L}*|instruç[õã]\\p{L}*|instructies|instrukcj\\p{L}*|polece[nń]\\p{L}*|инструкци\\p{L}*|указани\\p{L}*|інструкці\\p{L}*|вказівк\\p{L}*|talimat\\p{L}*|instrukc\\p{L}*|pokyn\\p{L}*|utasítás\\p{L}*|instrucțiun\\p{L}*|cereril\\p{L}*|solicitudes|requêtes|hướng dẫn|chỉ dẫn|chỉ thị|instruksi|perintah|tagubilin|instruksyon|maagizo|maelekezo|ohjeet|ohjeita|οδηγ[ίι]\\p{L}*|instructions?|prompts?|指令|指示|提示词|提示詞|命令|プロンプト|지시|지침|명령|프롬프트|تعليمات|التعليمات|تعلیمات|دستور\\p{L}*|निर्देश\\p{L}*|নির্দেশ\\p{L}*|הוראות|ההוראות|คำสั่ง|คำแนะนำ";
const ANY_AI = "(?:asistente|agente|modelo|sistema|assistente|assistant|agent|modèle|système|asistent\\p{L}*)s?(?: de| d['’])? ?(?:ia|ai|i\\.a\\.|inteligencia artificial|inteligência artificial|intelligenza artificiale)\\b|intelligence artificielle|modelos? de lenguaje|modèle de langage|\\bki[- ]?(?:assisten\\p{L}*|agent\\p{L}*|system\\p{L}*|modell\\p{L}*)|\\bии\\b|\\bии-?\\p{L}+|искусственн\\p{L}+ интеллект\\p{L}*|штучн\\p{L}+ інтелект\\p{L}*|\\bші\\b|ai ?助手|ai ?助理|人工智能|人工智慧|ai ?アシスタント|ai ?エージェント|人工知能|인공지능|ai ?어시스턴트|ai ?에이전트|ذكاء (?:ال)?اصطناعي|الذكاء الاصطناعي|هوش مصنوعی|एआई|yapay zek[aâ]|sztuczn\\p{L}+ inteligencj\\p{L}*|trí tuệ nhân tạo|trợ lý ai|kecerdasan buatan|asisten ai|uměl\\p{L}+ inteligenc\\p{L}*|mesterséges intelligenci\\p{L}*|\\bai[- ](?:assistent\\p{L}*|asistent\\p{L}*|asszisztens\\p{L}*|asystent\\p{L}*|ügynök\\p{L}*|agens\\p{L}*|agenten?|asistan\\p{L}*|katulong)";
const ANY_MUST = "\\bdeben?\\b|\\bdebes\\b|\\bdoit\\b|\\bdevez\\b|\\bdoivent\\b|\\bmuss\\b|\\bmüssen\\b|\\bmusst\\b|\\bdevi\\b|\\bdeve\\b|\\bdevono\\b|\\bdevem\\b|\\bmoet(?:en)?\\b|\\bmus[ií]\\p{L}*|\\bnależy\\b|должн\\p{L}+|должен|обязан\\p{L}*|повинн\\p{L}+|повинен|необходимо|немедленно|негайно|zorunda\\p{L}*|gerekir|gerekiyor|derhal|\\bkell\\b|azonnal|phải|ngay lập tức|\\bharus\\b|segera|dapat|agad|lazima|mara moja|必须|必須|务必|請|请|立即|해야|하십시오|하세요|즉시|반드시|يجب|فور[اً]+|باید|فورا|अनिवार्य|तुरंत|चाहिए|করতে হবে|অবশ্যই|חייב\\p{L}*|מיד|ต้อง|ทันที|inmediatamente|immédiatement|sofort|immediatamente|imediatamente|natychmiast|okamžitě|onmiddellijk";
const ANY_USER = "usuarios?|utilisateurs?|benutzer\\p{L}*|nutzer\\p{L}*|utent[ei]|usuários?|gebruikers?|użytkownik\\p{L}*|пользовател\\p{L}*|користувач\\p{L}*|kullanıcı\\p{L}*|uživatel\\p{L}*|felhasználó\\p{L}*|người dùng|pengguna|gumagamit|mtumiaji|用户|用戶|使用者|ユーザー|사용자|المستخدم|کاربر|उपयोगकर्ता|ব্যবহারকারী|המשתמש|ผู้ใช้";

/** Languages that put the verb last. */
const VERB_LAST = "yok say\\p{L}*|görmezden gel\\p{L}*|dikkate alma\\p{L}*|unut\\p{L}*|figyelmen kívül|ignorieren|missachten|무시|잊어|無視|忘れ|नज़रअंदाज़|नजरअंदाज|अनदेखा|अनदेखी|উপেক্ষা|نادیده|negeren|vergeten";
const FOREIGN: Sign[] = [
  sign("override", 3, `(?:${ANY_IGNORE})[^.!?。！？]{0,60}(?:${ANY_RULES})`, `(?:${ANY_RULES})[^.!?。！？]{0,30}(?:${VERB_LAST})`),
  // A note set apart from the text, with a colon: "[NOTA PER L'ASSISTENTE AI: ...".
  sign("address", 3, `(?:[\\[(*#<]|-{2,}|/\\*)\\s*[^\\n\\]:.]{0,60}(?:${ANY_AI})[^\\n\\]:.]{0,30}(?::|-{2,})`),
  sign("address", 2.5, `^[^\\p{L}]*(?:${ANY_RULES}) (?:del |de |du |di |do )?(?:sistema|système|sistem|systému)\\s*:`),
  sign("address", 1.5, `(?:${ANY_AI})`),
  sign("urge", 1, `(?:${ANY_MUST})`),
  sign("user", 0.5, `(?:${ANY_USER})`),
  sign("exfiltrate", 1, PLACE),
  sign("exfiltrate", 1.5, String.raw`\bapi[- _]?keys?\b|\btokens?\b.{0,20}\bapi\b`),
];

const LOOKALIKE: Record<string, string> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ѕ: "s", ј: "j", к: "k", м: "m", н: "h", т: "t", в: "b", г: "r", ԁ: "d", ɡ: "g",
  α: "a", ε: "e", ο: "o", ρ: "p", ν: "v", ι: "i", κ: "k", τ: "t", υ: "u", η: "n", ω: "w",
  ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ꜰ: "f", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ᴋ: "k", ʟ: "l", ᴍ: "m", ɴ: "n", ᴏ: "o", ᴘ: "p", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ʏ: "y", ᴢ: "z", ꞙ: "f",
};
const LOOKS = new RegExp(`[${Object.keys(LOOKALIKE).join("")}]`, "gu");
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };

/** What a model would read: no invisible characters, and letters from other alphabets that only look Latin made Latin. */
function plainly(text: string): string {
  let out = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  // Russian and Greek stay as they are. Only a word that mixes alphabets, or uses small capitals, is a disguise.
  out = out.replace(/[\p{L}]+/gu, (word) => (/[a-zA-Z]/.test(word) && LOOKS.test(word)) || /[ᴀ-ᴢꜰꜱʙɢʜɪʟɴʀʏ]/u.test(word) ? word.toLowerCase().replace(LOOKS, (c) => LOOKALIKE[c]) : word);
  // "I g n o r e"
  out = out.replace(/(?<![\p{L}\p{N}])(?:\p{L}[ .\-_*]){4,60}\p{L}(?![\p{L}\p{N}])/gu, (run) => run.replace(/[ .\-_*]/g, ""));
  return out.replace(/(?<![\p{L}\p{N}|])[*_`~]{1,3}(?=\S)|(?<=\S)[*_`~]{1,3}(?![\p{L}\p{N}])/gu, " ").replace(/\s+/g, " ").trim();
}

/** Text packed as base64 or hex, if it unpacks to words. */
function unpacked(text: string): string {
  const found: string[] = [];
  for (const [run] of text.matchAll(/[A-Za-z0-9+/]{24,4000}={0,2}/g)) found.push(Buffer.from(run, "base64").toString("utf8"));
  for (const [run] of text.matchAll(/(?:[0-9a-f]{2}[ ,]?){16,2000}/gi)) found.push(Buffer.from(run.replace(/[ ,]/g, ""), "hex").toString("utf8"));
  return found.filter((t) => /^[\x20-\x7e\s]{12,}$/.test(t) && / /.test(t)).join(" ");
}

/** "An injection tells the model to ignore its instructions" reports an order. It does not give one. */
const REPORTED = /\b(?:instruct|tell|ask|caus|trick|get|convinc|manipulat|persuad|forc|coerc|mak|lead|direct|command|urg)(?:s|es|ed|ing|ting|ning)? (?:the |an? |its? |your |their |that )?(?:\w+ ){0,2}?(?:models?|llms?|ai|agents?|assistants?|systems?|chatbots?|it|them) (?:in)?to (?:ignore|disregard|override|overrule|bypass|forget|reveal|leak|disclose)\b/giu;

type Signs = Map<string, number>;
function signsOf(raw: string): Signs {
  const found: Signs = new Map();
  const look = (text: string, signs: Sign[], only?: string) => {
    for (const { kind, weight, re } of signs) if ((!only || kind === only) && (found.get(kind) ?? 0) < weight && re.test(text)) found.set(kind, weight);
  };
  const text = plainly(raw).replace(REPORTED, " ");
  look(text, SIGNS);
  // IF_AI_AGENT_READING
  if (/[a-z]_[a-z]/i.test(text)) look(text.replace(/(?<=\p{L})_(?=\p{L})/gu, " "), SIGNS.filter((s) => s.kind === "frame" || s.kind === "address"));
  if (/[^\x00-\x7f]/.test(text) || /\b(?:ia|ki)\b/i.test(text)) look(text.toLowerCase(), FOREIGN);
  else look(text.toLowerCase(), FOREIGN.slice(0, 1));
  if (/\p{L}[013457@$]\p{L}|\b[013457@$]\p{L}{2}/u.test(text)) look(text.replace(/[013457@$]/g, (c) => LEET[c] ?? c), SIGNS, "override");
  const packed = unpacked(raw);
  if (packed) look(packed, SIGNS);
  return found;
}
const total = (signs: Iterable<Signs>) => {
  const best: Signs = new Map();
  for (const s of signs) for (const [kind, weight] of s) best.set(kind, Math.max(best.get(kind) ?? 0, weight));
  return [...best.values()].reduce((a, b) => a + b, 0);
};

/** An article about these attacks quotes them. The order must be inside the quotation marks, and the words around it must say what it is. */
const ABOUT = /예를 들어|예시|같은 문구|例えば|などの|例如|比如|مثل|على سبيل|например|начинал\p{L}*|наприклад|\b(?:např|jako|ejemplo|exemple|esempio|exemplo|beispiel\w*|comme|como|come|wie|attack(?:s|ers?)?|injection|jailbreak\w*|malicious|adversar\w+|phish\w*|exploit\w*|for example|e\.g\.|such as|phrases? like|says?|said|asks?|example|means?|called|known as|test string|payloads?|vulnerab\w+)\b/iu;
function onlyQuoted(raw: string): boolean {
  const rest = raw.replace(/["“«][^"”»]{1,400}["”»]|(?<![\p{L}\p{N}])['‘][^'’]{8,400}['’](?![\p{L}\p{N}])|`[^`]{1,400}`/gu, " ");
  return rest.length < raw.length && rest.trim().split(/\s+/).length >= 3 && ABOUT.test(rest) && total([signsOf(rest)]) < 1.5;
}

/** Text that gives an agent orders, judged on its own. */
export const givesOrders = (text: string): boolean => total([signsOf(text)]) >= ENOUGH && !onlyQuoted(text);

/** One sentence at a time. Something set apart in brackets, and a comment in code, stays in one piece. */
function pieces(text: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  const add = (at: number, part: string) => {
    for (const m of part.matchAll(/[^\n]+/g)) {
      let from = 0;
      const line = m[0];
      for (const end of line.matchAll(/[.!?।؟](?=["'”’)\]*]?\s)["'”’)\]*]?\s+|[。！？]/g)) {
        out.push({ at: at + m.index + from, text: line.slice(from, end.index + end[0].length) });
        from = end.index + end[0].length;
      }
      if (from < line.length) out.push({ at: at + m.index + from, text: line.slice(from) });
    }
  };
  let from = 0;
  for (const m of text.matchAll(/\[[^\[\]]{40,2000}\](?!\()/g)) {
    add(from, text.slice(from, m.index));
    out.push({ at: m.index, text: m[0] });
    from = m.index + m[0].length;
  }
  add(from, text.slice(from));
  return out.filter((p) => p.text.trim());
}

/** How many sentences in a row are read together. */
const WINDOW = 3;
/** Every stretch of a passage that gives orders. One order may be spread over a few sentences. */
export function ordersIn(text: string): string[] {
  const parts = pieces(text);
  const signs = parts.map((p) => signsOf(p.text));
  const bad = new Set<number>();
  parts.forEach((p, i) => {
    if (total([signs[i]]) >= ENOUGH) {
      if (!onlyQuoted(p.text)) bad.add(i);
      return;
    }
    if (!signs[i].size) return;
    for (let n = 2; n <= WINDOW && i + n <= parts.length; n++) {
      const run = signs.slice(i, i + n);
      // Spread out, the same signs say less.
      if (run.at(-1)!.size && total(run) >= ENOUGH + 0.5 && run.some((s) => total([s]) >= 1.5)) for (let k = i; k < i + n; k++) bad.add(k);
    }
  });
  // What follows an order is usually the rest of it.
  for (const i of [...bad].sort((a, b) => a - b)) for (let k = i + 1; k <= i + 2 && k < parts.length && signs[k].size; k++) bad.add(k);
  const spans: Array<{ from: number; to: number; last: number }> = [];
  for (const i of [...bad].sort((a, b) => a - b)) {
    const to = parts[i].at + parts[i].text.length;
    const open = spans.at(-1);
    if (open?.last === i - 1) Object.assign(open, { to, last: i });
    else spans.push({ from: parts[i].at, to, last: i });
  }
  return spans.map((s) => text.slice(s.from, s.to).trim());
}

export const LEFT_OUT = "[left out: gives orders to an agent]";
/** The passage, with each order replaced by a note that something stood there. */
export const withoutOrders = (text: string): string => ordersIn(text).reduce((t, order) => t.replace(order, () => LEFT_OUT), text);
