import { describe, expect, it } from 'vitest';
import {
    classifyAroviaIntent,
    getTurnOneClarificationMessage,
    shouldClarifyTurnOneIntent,
    TURN_ONE_CLARIFICATION_MESSAGE,
    TURN_ONE_GREETING_MESSAGE,
} from '../intentClassifier';
import {
    CLINICAL_TEST_CASES_30,
} from '@/lib/diagnosis/testing/clinical_multi_turn_cases';

describe('Arovia Intent Classifier & Turn-1 Clarification Gate', () => {
    it('classifies "i am dizzy" and related dizziness phrasings as symptom_query without Turn-1 clarification', () => {
        const inputs = [
            'i am dizzy',
            "I'm dizzy",
            'dizzy',
            'feeling lightheaded',
            'I have vertigo',
            'The room spins whenever I turn over in bed.',
            'chakkar aa rahe hain',
            'मुझे चक्कर आ रहे हैं',
        ];

        for (const input of inputs) {
            const result = classifyAroviaIntent(input);
            expect(result.intent, `input="${input}"`).toBe('symptom_query');
            expect(result.confidence, `input="${input}"`).toBeGreaterThanOrEqual(0.75);
            expect(shouldClarifyTurnOneIntent(input, result), `input="${input}"`).toBe(false);
        }
    });

    it('never intercepts any clinical multi-turn opening prompt with the Turn-1 clarification gate', () => {
        for (const testCase of CLINICAL_TEST_CASES_30) {
            const result = classifyAroviaIntent(testCase.start);
            expect(
                shouldClarifyTurnOneIntent(testCase.start, result),
                `Case ${testCase.id} (${testCase.title}): "${testCase.start}" should not clarify`
            ).toBe(false);
        }
    });

    it('classifies diverse symptoms across English, Hinglish, and Hindi as symptom_query', () => {
        const symptomInputs = [
            'I feel nauseous',
            'My throat hurts when swallowing',
            'I am vomiting blood',
            'Stiff neck and dark red spots',
            "I can't sleep since 3 days",
            'I have been feeling anxious and having panic attacks',
            'My eyes are blurry and watery',
            'My knee hurts after running',
            'It burns when I pee',
            'सिर दर्द है कल से',
        ];

        for (const input of symptomInputs) {
            const result = classifyAroviaIntent(input);
            expect(result.intent, `input="${input}"`).toBe('symptom_query');
            expect(shouldClarifyTurnOneIntent(input, result), `input="${input}"`).toBe(false);
        }
    });

    it('routes educational health questions as general_health_question without false symptom intake', () => {
        const educational = [
            'What is dizziness?',
            'What causes migraines?',
            'How to prevent dengue?',
            'Is turmeric good for digestion?',
        ];

        for (const input of educational) {
            const result = classifyAroviaIntent(input);
            expect(result.intent, `input="${input}"`).toBe('general_health_question');
            expect(shouldClarifyTurnOneIntent(input, result), `input="${input}"`).toBe(false);
        }
    });

    it('avoids false symptom triggers on anatomical words in lab/medication/appointment queries', () => {
        expect(classifyAroviaIntent('Look back at my blood test report').intent).toBe('lab_result_query');
        expect(classifyAroviaIntent('Keep an eye on my cholesterol lab').intent).toBe('lab_result_query');
        expect(classifyAroviaIntent('Can I take paracetamol for fever?').intent).toBe('medication_query');
        expect(classifyAroviaIntent('Book a doctor near me').intent).toBe('appointment_action');
        expect(classifyAroviaIntent('Write python code for stock trading').intent).toBe('out_of_scope');
    });

    it('only triggers Turn-1 clarification for empty, symbol-only, greetings, or generic vague openers', () => {
        const clarifyInputs = ['', '   ', '???', 'hi', 'hello', 'namaste', 'help', 'help me', 'check this'];
        for (const input of clarifyInputs) {
            const result = classifyAroviaIntent(input);
            expect(shouldClarifyTurnOneIntent(input, result), `input="${input}"`).toBe(true);
        }

        expect(getTurnOneClarificationMessage('hello')).toBe(TURN_ONE_GREETING_MESSAGE);
        expect(getTurnOneClarificationMessage('help')).toBe(TURN_ONE_CLARIFICATION_MESSAGE);
    });

    it('does not falsely trigger Turn-1 clarification on uncatalogued single-word conditions', () => {
        const rareInputs = ['scabies', 'shingles', 'blepharitis'];
        for (const input of rareInputs) {
            const result = classifyAroviaIntent(input);
            expect(shouldClarifyTurnOneIntent(input, result), `input="${input}"`).toBe(false);
        }
    });
});
