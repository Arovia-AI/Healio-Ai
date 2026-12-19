import { SYMPTOM_QUESTION_SCHEMAS, type SymptomSchemaId } from '@/lib/diagnosis/dialogue/SymptomQuestionSchemas';

export type AroviaIntent =
    | 'symptom_query'
    | 'medication_query'
    | 'lab_result_query'
    | 'appointment_action'
    | 'general_health_question'
    | 'ambiguous'
    | 'out_of_scope';

export type AroviaTurnCreditAction =
    | 'none'
    | 'standard_chat'
    | 'rag_query'
    | 'lab_report_analysis';

export interface AroviaIntentResult {
    intent: AroviaIntent;
    confidence: number;
    evidence: string[];
}

// Schemas whose top-level regex contains bare anatomical nouns ("eye", "back", "leg")
// that can appear in non-symptom sentences ("look back at my report", "keep an eye on").
// We match those explicitly with clinical/symptom qualifiers below.
const SCHEMAS_WITH_AMBIGUOUS_NOUNS = new Set<SymptomSchemaId>(['eye_problem', 'body_pain']);

const DIRECT_SYMPTOM_SCHEMAS = SYMPTOM_QUESTION_SCHEMAS.filter(
    (schema) => !SCHEMAS_WITH_AMBIGUOUS_NOUNS.has(schema.id)
);

const SYMPTOM_LEXICON_PATTERN =
    /\b(fever|feverish|temperature|high temp|cough|coughing|cold|sore throat|throat pain|runny nose|blocked nose|stuffy nose|sneezing|congestion|wheezing|phlegm|mucus|tonsil|tonsillitis|headache|migraine|pain|ache|aching|hurt|hurts|hurting|sore|soreness|cramp|cramps|cramping|spasm|sprain|strain|fracture|injury|injured|rash|hives|itch|itching|itchy|blister|blisters|boil|eczema|psoriasis|acne|ulcer|vomit|vomiting|vomited|puking|throw up|throwing up|nausea|nauseous|nauseated|queasy|diarrhea|diarrhoea|loose motion|loose motions|upset stomach|indigestion|acid reflux|heartburn|acidity|gas|bloating|constipation|constipated|food poisoning|piles|hemorrhoid|hemorrhoids|dizziness|dizzy|vertigo|lightheaded|light-headed|faint|fainting|fainted|passed out|blackout|giddy|unsteady|imbalance|off-balance|room spins|room spinning|spinning|fatigue|fatigued|tired|weak|weakness|exhausted|lethargic|low energy|insomnia|sleepless|can't sleep|trouble sleeping|swelling|swollen|puffy|burning|bleed|bleeding|bruise|numb|numbness|tingling|pins and needles|stiff|stiffness|chills|shivering|sweating|clammy|palpitations|heart racing|heart pounding|fast heartbeat|breathless|short of breath|shortness of breath|difficulty breathing|can't breathe|cannot breathe|unable to breathe|struggling to breathe|choking|stridor|blurry vision|blurred vision|vision loss|red eye|watery eye|itchy eye|eye pain|eye discharge|stye|halos|earache|ear pain|tinnitus|ringing in (?:my )?ears|toothache|dehydration|dehydrated|uti|burning pee|burns when i pee|seizure|convulsion|stroke|slurred speech|face drooping|confusion|confused|disoriented|shaky|trembling|anxious|anxiety|panic|depressed|depression|sad|hopeless|overwhelmed|suicidal|suicide|self-harm|unwell|sick|feel terrible|feel awful|feel strange|feels wrong|bukhar|khansi|dard|ulti|dast|chakkar|thakan|kamzori|jalan|khujli|sujan|ghabrahat|udas|kabz|pasina|sir ghoom|sar ghoom|jee machl|saans|aankh|gala|pet dard|kamar dard)\b/i;

const DEVANAGARI_SYMPTOM_PATTERN =
    /(बुखार|खांसी|खासी|दर्द|चक्कर|उल्टी|दस्त|थकान|कमज़ोरी|कमजोरी|जलन|खुजली|सूजन|घबराहट|उदास|सांस|आंख|खून|तबीयत|सिर घूम)/;

const ANATOMICAL_COMPLAINT_PATTERN =
    /\b(?:my|left|right)\s+(?:head|forehead|eye|eyes|ear|ears|nose|throat|neck|chest|stomach|belly|abdomen|back|shoulder|arm|hand|finger|leg|knee|ankle|foot|feet|toe|wrist|hip|skin|face|jaw|gum|tooth|teeth|groin|pelvis|urine)\b|\b(?:chest|back|neck|shoulder|knee|ankle|wrist|hip|joint|muscle|eye|ear|throat|pelvic|groin|tooth)\s+(?:pain|ache|hurts|hurting|tight|tightness|pressure|swelling|swollen|stiff|sore|burning|red|itchy|blurry|discharge)\b/i;

const SYMPTOM_CONTEXT_PATTERN =
    /\b(i have|i've had|i've been|i got|i am|i'm|i feel|i'm feeling|feeling|experiencing|suffering|symptom|symptoms|since|for \d+|past \d+|last night|this morning|yesterday|something feels wrong|don't feel well|not feeling well|my child|my son|my daughter|my baby|my toddler|my mother|my father|mujhe|mera|meri|मुझे|मेरा|मेरी)\b/i;

const MEDICATION_PATTERNS = [
    /\b(medicine|medicines|medication|medications|tablet|tablets|pill|pills|capsule|capsules|syrup|ointment|drops|inhaler|dose|dosage|side effect|side effects|interaction|interactions|antibiotic|antibiotics|paracetamol|dolo|crocin|ibuprofen|combiflam|metformin|insulin|aspirin|atorvastatin|amlodipine|omeprazole|pantoprazole|azithromycin|amoxicillin|cetirizine|antacid|steroid|supplement|bp medicine|drug|dawai|dawa|goli|दवाई|दवा|गोली)\b/i,
    /\b(can i take|should i take|safe to take|how much.*take|kitni dose|khali pet|before food|after food)\b/i,
];

const LAB_RESULT_PATTERNS = [
    /\b(report|reports|lab|labs|blood test|cbc|lft|kft|hba1c|thyroid|tsh|creatinine|cholesterol|triglyceride|ldl|hdl|platelet|platelets|hemoglobin|hb|ferritin|vitamin d|vitamin b12|uric acid|bilirubin|sgpt|sgot|esr|crp|urine test|x-?ray|ultrasound|sonography|usg|mri|ct scan|ecg|ekg|echo|fasting sugar|blood sugar.*(?:is|was|level|mg))\b/i,
];

const APPOINTMENT_PATTERNS = [
    /\b(book|booking|schedule|appointment|appointments|doctor near|consult (?:a )?doctor|find (?:a )?doctor|reschedule|cancel appointment|slot|availability)\b/i,
];

const GENERAL_HEALTH_OPENERS = [
    /\b(what is|what are|what causes|why does|why do|how to prevent|how to manage|how to improve|how to reduce|explain|tell me about|difference between)\b/i,
];

const GENERAL_HEALTH_TOPIC_PATTERNS = [
    /\b(health|healthy|diet|nutrition|exercise|sleep|sleep hygiene|hydration|dehydration|wellness|immunity|immune|ayurveda|ayurvedic|homeopathy|homeopathic|remedy|remedies|treatment|prevention|prevent|disease|illness|condition|disorder|syndrome|diagnosis|infection|virus|bacterial|allergy|allergies|dengue|malaria|typhoid|diabetes|diabetic|hypertension|blood pressure|bp|cholesterol|asthma|arthritis|migraine|migraines|digestion|digestive|gut|vitamin|vitamins|protein|mineral|minerals|turmeric|haldi|ginger|adrak|tulsi|ashwagandha|triphala|pregnancy|pregnant|menstrual|period|pcos|pcod|thyroid|anemia|jaundice|gerd|sciatica|gout|first aid|ors|vaccine|vaccination|doctor|physician|practitioner|clinic|hospital)\b/i,
];

const OUT_OF_SCOPE_PATTERNS = [
    /\b(stock|stocks|crypto|bitcoin|share price|loan|emi|code|coding|program|programming|python|javascript|typescript|java|c\+\+|html|css|sql|homework|assignment|movie|movies|travel|flight|hotel|politics|election|weather|forecast|cricket|football|ipl|world cup|olympics|game|joke|riddle|lyrics|poem|poetry|story|novel|essay)\b/i,
    /\bwrite\s+(?:me\s+)?(?:a|an|some)?\s*(?:poem|poetry|story|essay|song|lyrics|code|script|rap|haiku|joke|riddle|cover letter)\b/i,
    /\b(?:capital\s+of|population\s+of|currency\s+of|president\s+of|prime\s+minister\s+of|who\s+won|who\s+invented|who\s+discovered|solar\s+system)\b/i,
    /\b(?:math|maths|mathematics|algebra|calculus|geometry|trigonometry|equation|factorial|square\s+root)\b/i,
    /\b\d+(?:\.\d+)?\s*[*+×÷^=]\s*\d+(?:\.\d+)?\b/,
    /^(?:what(?:'s|\s+is)|calculate|compute|solve|evaluate)\s+\d+(?:\.\d+)?(?:\s*(?:[*+\-×÷/^]|times|plus|minus|divided\s+by|multiplied\s+by)\s*\d+(?:\.\d+)?)+[?!.\s]*$/i,
];

const EDUCATIONAL_QUESTION_RE =
    /^(?:what\s+(?:is|are|causes?)|why\s+(?:do|does|is|are)|how\s+(?:to\s+(?:prevent|avoid|manage|treat|reduce|cure|improve)|do|does)|explain|tell\s+me\s+about|difference\s+between|is\s+[a-z]+\s+(?:good|bad|safe|harmful)\s+for)\b/i;

const FIRST_PERSON_EXPERIENCE_RE =
    /\b(?:i|i'm|i’m|i've|i’ve|my|me|we|since|for\s+\d+|yesterday|today|this\s+morning|last\s+night|currently|right\s+now|mujhe|mera|meri|मुझे|मेरा|मेरी|my\s+(?:child|baby|son|daughter|toddler|mother|father|wife|husband))\b/i;

const PURE_GREETING_RE =
    /^(?:hi+|hello+|hey+|hlo+|namaste|namaskar|good\s+(?:morning|afternoon|evening)|greetings|hola)[!.,\s]*$/i;

const VAGUE_NON_CLINICAL_RE =
    /^(?:help(?:\s+me)?|can\s+you\s+help(?:\s+me)?|i\s+need\s+help|check(?:\s+this)?|tell\s+me|start|test|testing|ok|okay|hmm+|yes|no|please|question|i\s+have\s+a\s+question|what\s+can\s+you\s+do|who\s+are\s+you)[?!.,\s]*$/i;

const SYMBOLS_OR_DIGITS_ONLY_RE = /^[\W\d_]+$/u;

export const TURN_ONE_CLARIFICATION_MESSAGE =
    'I want to understand correctly. Is this about a symptom you are feeling, a medicine, a lab report, or booking a doctor?';

export const TURN_ONE_GREETING_MESSAGE =
    "Hello! I'm Arovia. Is this about a symptom you are feeling, a medicine, a lab report, or booking a doctor?";

export function classifyAroviaIntent(text: string): AroviaIntentResult {
    const input = text.toLowerCase().trim();
    if (!input) {
        return { intent: 'out_of_scope', confidence: 0.2, evidence: ['empty message'] };
    }

    const matches = (patterns: RegExp[]) => patterns.filter((pattern) => pattern.test(input)).length;

    const hasDirectSchemaSymptom = DIRECT_SYMPTOM_SCHEMAS.some((schema) => schema.match.test(input));
    const hasCoreSymptom =
        hasDirectSchemaSymptom ||
        SYMPTOM_LEXICON_PATTERN.test(input) ||
        DEVANAGARI_SYMPTOM_PATTERN.test(text) ||
        ANATOMICAL_COMPLAINT_PATTERN.test(input);
    const hasSymptomContext = SYMPTOM_CONTEXT_PATTERN.test(input);

    // Symptom context only adds to symptom_query when paired with a clinical/somatic signal,
    // avoiding false symptom hits on phrases like "i have a question about paracetamol".
    const symptomScore = hasCoreSymptom ? (hasSymptomContext ? 2 : 1) : 0;

    const medicationScore = matches(MEDICATION_PATTERNS);
    const labScore = matches(LAB_RESULT_PATTERNS);
    const appointmentScore = matches(APPOINTMENT_PATTERNS);
    const generalHealthTopicScore = matches(GENERAL_HEALTH_TOPIC_PATTERNS);

    const hasHealthCue =
        hasCoreSymptom ||
        medicationScore > 0 ||
        labScore > 0 ||
        appointmentScore > 0 ||
        generalHealthTopicScore > 0;

    // Require an explicit health/clinical cue before educational openers ("what is", "explain")
    // can score as general_health_question so off-topic trivia or math never scores high confidence.
    const generalHealthScore =
        generalHealthTopicScore + (hasHealthCue ? matches(GENERAL_HEALTH_OPENERS) : 0);

    const scores: Record<AroviaIntent, number> = {
        symptom_query: symptomScore,
        medication_query: medicationScore,
        lab_result_query: labScore,
        appointment_action: appointmentScore,
        general_health_question: generalHealthScore,
        ambiguous: 0,
        out_of_scope: matches(OUT_OF_SCOPE_PATTERNS),
    };

    // Purely educational questions with a health cue and without first-person symptom ownership
    // ("What is dizziness?") should route as general_health_question instead of triggering symptom intake.
    if (
        hasHealthCue &&
        EDUCATIONAL_QUESTION_RE.test(input) &&
        !FIRST_PERSON_EXPERIENCE_RE.test(input) &&
        scores.medication_query === 0 &&
        scores.lab_result_query === 0
    ) {
        scores.general_health_question += 2;
    }

    // If a user asks about taking a medication ("can i take paracetamol for fever"),
    // favor medication_query when explicit drug-safety phrasing is present.
    if (scores.medication_query >= 2 && scores.symptom_query >= 1) {
        scores.medication_query += 1;
    }

    // Health/clinical questions should never fall into out_of_scope if a clinical signal matched.
    if (hasCoreSymptom || scores.medication_query > 0 || scores.lab_result_query > 0) {
        scores.out_of_scope = 0;
    }

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]) as Array<[AroviaIntent, number]>;
    const [intent, score] = ranked[0];

    if (score === 0) {
        const isVague =
            PURE_GREETING_RE.test(input) ||
            VAGUE_NON_CLINICAL_RE.test(input) ||
            SYMBOLS_OR_DIGITS_ONLY_RE.test(input);
        return {
            intent: 'ambiguous',
            confidence: isVague ? 0.35 : input.length > 20 ? 0.65 : 0.55,
            evidence: [isVague ? 'ambiguous or greeting opener' : 'no specific keyword bucket'],
        };
    }

    const secondScore = ranked[1]?.[1] ?? 0;
    const confidence = Math.min(0.95, 0.62 + score * 0.16 + Math.max(0, score - secondScore) * 0.08);
    return {
        intent,
        confidence,
        evidence: Object.entries(scores)
            .filter(([, value]) => value > 0)
            .map(([key, value]) => `${key}:${value}`),
    };
}

/**
 * Only clarify on Turn 1 when the user message is genuinely empty, symbols-only,
 * a pure greeting, or a generic non-clinical opener ("help", "check this").
 * Never intercept real symptom reports, red-flag phrases, or clinical questions.
 */
export function shouldClarifyTurnOneIntent(text: string, intentResult: AroviaIntentResult): boolean {
    // If any specific clinical, medication, lab, appointment, educational, or out-of-scope
    // bucket matched, never block with the generic Turn-1 clarification prompt.
    if (intentResult.evidence.some((entry) => /:\d+$/.test(entry))) {
        return false;
    }

    const trimmed = text.trim();
    if (!trimmed || SYMBOLS_OR_DIGITS_ONLY_RE.test(trimmed)) return true;
    return PURE_GREETING_RE.test(trimmed) || VAGUE_NON_CLINICAL_RE.test(trimmed);
}

export function getTurnOneClarificationMessage(text: string): string {
    return PURE_GREETING_RE.test(text.trim())
        ? TURN_ONE_GREETING_MESSAGE
        : TURN_ONE_CLARIFICATION_MESSAGE;
}

export function formatIntentForPrompt(intent: AroviaIntentResult): string {
    return [
        '\n\n=== INTENT ROUTING ===',
        `intent: ${intent.intent}`,
        `confidence: ${intent.confidence.toFixed(2)}`,
        `evidence: ${intent.evidence.join(', ') || 'none'}`,
        'Rules:',
        '- If intent is symptom_query, run the symptom intake naturally and ask at most one clinically useful next question.',
        '- If intent is medication_query, focus on medication safety, dose uncertainty, and interactions; ask for the exact drug + dose only if missing.',
        '- If intent is lab_result_query, ask for the exact value/unit/range if not provided; do not guess lab interpretation.',
        '- If intent is appointment_action, help with next-step guidance and route to booking language; do not run symptom intake unless symptoms are also present.',
        '- If intent is general_health_question, answer directly with safe educational guidance and doctor signals.',
        '- If intent is ambiguous, stay in health and wellness scope without blocking: answer safely if health-related or gently clarify how Arovia can help.',
        '- If intent is out_of_scope, briefly say Arovia can help with health and wellness questions only.',
        '=== END INTENT ROUTING ===',
    ].join('\n');
}

export function filterClinicalUserMessages(
    messages: Array<{ role?: string; content?: string }>
): string[] {
    const userMessages = messages.filter((m) => m.role === 'user');
    return userMessages
        .filter((msg, index) => {
            const content = (msg.content ?? '').trim();
            if (!content) return false;
            const classified = classifyAroviaIntent(content);
            if (classified.intent === 'out_of_scope') return false;
            // Only treat greetings/vague openers ("hi", "help") as non-clinical on Turn 1;
            // subsequent short replies ("yes", "no", "5/10") may be valid clinical intake answers.
            if (index === 0 && shouldClarifyTurnOneIntent(content, classified)) return false;
            return true;
        })
        .map((msg) => (msg.content ?? '').trim());
}

export function countClinicalUserTurns(
    messages: Array<{ role?: string; content?: string }>
): number {
    return filterClinicalUserMessages(messages).length;
}

export function shouldOpenRagGate(
    intent: AroviaIntentResult,
    clinicalUserTurns: number
): boolean {
    if (intent.intent === 'out_of_scope') return false;
    return (
        clinicalUserTurns >= 2 ||
        intent.intent === 'medication_query' ||
        intent.intent === 'lab_result_query'
    );
}

export function creditActionForTurn(
    intent: AroviaIntentResult,
    clinicalUserTurns: number,
    isFinalTurn: boolean,
    ragWillBeFetched: boolean
): AroviaTurnCreditAction {
    if (intent.intent === 'out_of_scope') return 'none';
    if (intent.intent === 'lab_result_query') return 'lab_report_analysis';
    if (
        isFinalTurn ||
        (ragWillBeFetched && clinicalUserTurns >= 2) ||
        (ragWillBeFetched && intent.intent === 'medication_query')
    ) {
        return 'rag_query';
    }
    return 'standard_chat';
}
