# Vikriti Calculation: Dynamic Imbalance Assessment

## 1. Concept: The State of Imbalance
Vikriti represents the "current state" of an individual's doshas. It is **dynamic** and reactive to external stimuli.

## 2. The Algorithm: Deviation from Prakriti
The engine (`src/lib/ayurveda/vikriti/vikritiEngine.ts`) starts from the user's Prakriti and adds current signals on top of it.

### Step 1: Baseline
The baseline is the user's Prakriti percentages. If the user has no Prakriti, the baseline is an equal split (33.33 / 33.33 / 33.33).
The baseline is worth 100 points in total, split by Prakriti:
$$Base(d) = Prakriti\%(d)$$

### Step 2: Signal accumulation
Points are added for each lifestyle, diet or symptom signal.
**Example**:
- Sleep Duration < 6hrs $\rightarrow$ Vata +10
- Sleep Duration > 8hrs $\rightarrow$ Kapha +10
- Chronic Stress $\rightarrow$ Vata +15, Pitta +10

Each rule that fires counts as one signal. All predominant tastes together count as one signal.

### Step 3: Minimum signals
With fewer than 2 signals (`MIN_VIKRITI_SIGNALS`), no verdict is given:
- `evaluateVikriti()` returns `status: 'insufficient-signals'`.
- `assessVikriti()` returns the baseline unchanged, with severity 0.

The season is **not** a signal. On its own it can never create an imbalance.

### Step 4: Seasonal provocation (Ritucharya)
Only when there are enough signals, the season's provoked dosha gets:
$$Points(Dosha_{provoked}) = Points(Dosha_{provoked}) + 15$$

### Step 5: Normalization
$$Score\%(d) = \frac{Base(d) + Points(d)}{\sum_{all} \left(Base + Points\right)} \times 100$$

## 3. Severity Formula
Severity expresses how far the current state has moved away from the user's Prakriti (or from 33.33% each when there is no Prakriti).
$$Deviation = \frac{1}{2} \sum_{d \in \{vata,\,pitta,\,kapha\}} |Score\%(d) - Prakriti\%(d)|$$
$$Severity = \min(100, \operatorname{round}(Deviation \times 2))$$

Deviation is the share of the percentage (0-100) that has shifted away from Prakriti. A user whose current state equals their Prakriti has severity 0, even if their Prakriti is strongly dominated by one dosha.

**Scale**:
- **0-20**: Balanced (Sama)
- **21-40**: Mild imbalance
- **41-60**: Moderate imbalance
- **61-80**: Severe imbalance
- **81-100**: Critical imbalance

**Previous formula (replaced):** `|Score_max - 33.33| x 2`. Because the seasonal +15 was always added and then normalized, a symptom-free user scored 100% of the season's dosha, with severity 100.

## 4. Feature: Contributing Factors logic
The `identifyContributingFactors()` function iterates through user inputs and uses conditional logic to map "Aggravators":
- **Algorithm**: If $Input(i) = \text{BadHabit}$ AND $Factor(i)$ correlates with $Dosha_{dominant}$, then add to `contributingFactors` list.

## 5. UI Buttons and Actions
- **Get Guidance Button**: Triggers `getSeasonalGuidance()`.
- **Log Symptom Button**: Appends values to the `symptoms` array, which the engine evaluates as high-weight evidence.
