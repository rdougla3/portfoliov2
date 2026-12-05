import type { ResearchSseEvent } from '../../cloudflare/research-agent';

export interface ReplayScenario {
  id: string;
  badge: string;
  label: string;
  query: string;
  events: ResearchSseEvent[];
}

export const RESEARCH_REPLAYS: ReplayScenario[] = [
  {
    id: 'dsm-revision-loop',
    badge: '2× LOOP + REVISION',
    label: 'Multi-Hop + Validation Fix (DSM-5 vs DSM-4)',
    query: 'What psychiatric illnesses are mentioned in the DSM-5 that are not mentioned in the DSM-4?',
    events: [
      {
        type: 'run_started',
        query: 'What psychiatric illnesses are mentioned in the DSM-5 that are not mentioned in the DSM-4?',
        timestamp: 1733350000000,
      },
      { type: 'node_entered', node: 'search', round: 1 },
      {
        type: 'queries_planned',
        round: 1,
        queries: [
          { query: 'APA DSM-5 new disorders added from DSM-IV official highlights', results_count: 3 },
          { query: 'DSM-5 diagnostic changes newly introduced classifications', results_count: 3 },
        ],
      },
      {
        type: 'sources_retrieved',
        round: 1,
        addedCount: 3,
        sources: [
          {
            source_id: 1,
            title: 'Highlights of Changes from DSM-IV-TR to DSM-5 — American Psychiatric Association',
            url: 'https://psychiatry.org/psychiatrists/practice/dsm',
            date: '2013-05-18',
            chars: 9420,
          },
          {
            source_id: 2,
            title: 'DSM-IV to DSM-5 Changes: Overview — NCBI Bookshelf (SAMHSA)',
            url: 'https://ncbi.nlm.nih.gov/books/NBK519711',
            date: '2016-06-01',
            chars: 9850,
          },
          {
            source_id: 3,
            title: 'Feeding and Eating Disorders in DSM-5 — National Eating Disorders Association',
            url: 'https://nimh.nih.gov/health/topics/eating-disorders',
            date: '2023-01-10',
            chars: 6120,
          },
        ],
      },
      { type: 'node_entered', node: 'synthesis', round: 1 },
      {
        type: 'synthesis_completed',
        sufficient: false,
        sourceCount: 3,
        gaps: [
          'Verify standalone DSM-5 status of Hoarding Disorder, Excoriation Disorder, and Premenstrual Dysphoric Disorder (moved out of DSM-IV Appendix B).',
        ],
        sources: [
          {
            source_id: 1,
            summary: 'Identifies Disruptive Mood Dysregulation Disorder (DMDD) and Binge-Eating Disorder as newly codified main-text diagnoses in DSM-5.',
            key_excerpts: [
              'Disruptive mood dysregulation disorder (DMDD) was added to address concerns about overdiagnosis of pediatric bipolar disorder.',
            ],
          },
          {
            source_id: 2,
            summary: 'Documents reclassification of obsessive-compulsive related disorders and neurodevelopmental updates.',
            key_excerpts: ['Binge-eating disorder moved from DSM-IV Appendix B into the main diagnostic text of DSM-5.'],
          },
        ],
      },
      {
        type: 'gate_decision',
        gate: 'evidence_gate',
        next: 'search',
        reason: 'Evidence gaps remain (1) — looping back to SEARCH round 2.',
      },
      { type: 'node_entered', node: 'search', round: 2 },
      {
        type: 'queries_planned',
        round: 2,
        queries: [
          { query: 'Hoarding disorder Excoriation disorder PMDD new in DSM-5 NCBI NBK519704', results_count: 3 },
        ],
      },
      {
        type: 'sources_retrieved',
        round: 2,
        addedCount: 2,
        sources: [
          {
            source_id: 4,
            title: 'Impact of the DSM-IV to DSM-5 Changes on Obsessive-Compulsive and Related Disorders — SAMHSA',
            url: 'https://ncbi.nlm.nih.gov/books/NBK519704',
            date: '2016-06-01',
            chars: 8740,
          },
          {
            source_id: 5,
            title: 'Depressive Disorders: DSM-5 Selections — Premenstrual Dysphoric Disorder',
            url: 'https://pubmed.ncbi.nlm.nih.gov/23679397',
            date: '2013-06-01',
            chars: 5210,
          },
        ],
      },
      { type: 'node_entered', node: 'synthesis', round: 2 },
      {
        type: 'synthesis_completed',
        sufficient: true,
        sourceCount: 4,
        gaps: [],
        sources: [
          {
            source_id: 1,
            summary: 'Confirms DMDD, Social (Pragmatic) Communication Disorder, and Mild Neurocognitive Disorder as new DSM-5 additions.',
            key_excerpts: ['DMDD is a new diagnosis for children up to age 18 exhibiting persistent irritability.'],
          },
          {
            source_id: 2,
            summary: 'Confirms Binge-Eating Disorder graduated from DSM-IV research appendix to formal diagnosis.',
            key_excerpts: ['Binge-eating disorder is now a formal diagnosis in DSM-5 Feeding and Eating Disorders.'],
          },
          {
            source_id: 4,
            summary: 'Confirms Hoarding Disorder and Excoriation (Skin-Picking) Disorder are newly distinct diagnoses in DSM-5.',
            key_excerpts: [
              'DSM-5 includes two new disorders in the OCRD chapter: hoarding disorder and excoriation (skin-picking) disorder.',
            ],
          },
          {
            source_id: 5,
            summary: 'Confirms Premenstrual Dysphoric Disorder (PMDD) moved from DSM-IV Appendix B to main Depressive Disorders.',
            key_excerpts: ['PMDD was elevated from Appendix B in DSM-IV to the main body of DSM-5.'],
          },
        ],
      },
      {
        type: 'gate_decision',
        gate: 'evidence_gate',
        next: 'report',
        reason: 'Evidence judged sufficient — advancing to REPORT.',
      },
      { type: 'node_entered', node: 'report', round: 1 },
      {
        type: 'report_drafted',
        revisionRound: 0,
        report: {
          outcome: 'answered',
          answer:
            'The DSM-5 introduced several standalone psychiatric diagnoses not present as formal main-text disorders in DSM-IV, including Disruptive Mood Dysregulation Disorder (DMDD) [1], Hoarding Disorder and Excoriation (Skin-Picking) Disorder [2], and Restless Legs Syndrome. Additionally, Binge-Eating Disorder [3] and Premenstrual Dysphoric Disorder (PMDD) [4] were elevated from DSM-IV Appendix B into full diagnostic categories.',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://psychiatry.org/psychiatrists/practice/dsm', reference: 'American Psychiatric Association. (2013). *Highlights of changes from DSM-IV-TR to DSM-5*.' },
            { citation_id: 2, source_id: 4, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519704', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *Impact of the DSM-IV to DSM-5 changes on obsessive-compulsive and related disorders*.' },
            { citation_id: 3, source_id: 2, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519711', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *DSM-IV to DSM-5 changes: Overview*.' },
            { citation_id: 4, source_id: 5, source_url: 'https://pubmed.ncbi.nlm.nih.gov/23679397', reference: 'Epperson, C. N., et al. (2013). *Premenstrual dysphoric disorder: Evidence for a new category for DSM-5*.' },
          ],
        },
      },
      { type: 'node_entered', node: 'validation', round: 1 },
      {
        type: 'validation_completed',
        validationRound: 1,
        evaluation: {
          revision_needed: true,
          feedback:
            'Claim labelled insufficient: "Restless Legs Syndrome was introduced in DSM-5" (Remove Restless Legs Syndrome — none of the retrieved sources document RLS, and every claim must be grounded in retrieved passages.)',
          claims: [
            {
              claim: 'DMDD was introduced as a new diagnosis in DSM-5.',
              citation_ids: [1],
              supporting_excerpt: 'DMDD is a new diagnosis for children up to age 18 exhibiting persistent irritability.',
              source_quality: 'Official professional association (APA)',
              verification_label: 'supported',
              verification_reason: 'Directly supported by Source 1.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
            {
              claim: 'Hoarding Disorder and Excoriation (Skin-Picking) Disorder were added to DSM-5.',
              citation_ids: [2],
              supporting_excerpt: 'DSM-5 includes two new disorders in the OCRD chapter: hoarding disorder and excoriation (skin-picking) disorder.',
              source_quality: 'Federal government clinical monograph (SAMHSA)',
              verification_label: 'supported',
              verification_reason: 'Directly supported by Source 4.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
            {
              claim: 'Restless Legs Syndrome was introduced as a standalone DSM-5 disorder.',
              citation_ids: [],
              supporting_excerpt: '',
              source_quality: 'Uncited',
              verification_label: 'insufficient',
              verification_reason: 'Uncited claim not backed by retrieved passages.',
              handled_in_draft: false,
              fix_suggestion: 'Remove the uncited mention of Restless Legs Syndrome.',
            },
          ],
        },
      },
      {
        type: 'gate_decision',
        gate: 'validation_gate',
        next: 'report',
        reason: 'Validation flagged 1 issue(s) — looping to REPORT revision 1/2.',
      },
      { type: 'node_entered', node: 'report', round: 2 },
      {
        type: 'report_drafted',
        revisionRound: 1,
        report: {
          outcome: 'answered',
          answer:
            'Several diagnostic categories appear as formal main-text disorders in the DSM-5 that were either absent from DSM-IV or previously listed only as research criteria in DSM-IV Appendix B:\n\n- **Newly added diagnoses:** **Disruptive Mood Dysregulation Disorder (DMDD)** [1], **Hoarding Disorder** [2], and **Excoriation (Skin-Picking) Disorder** [2] were introduced as distinct classifications in DSM-5.\n- **Elevated from DSM-IV Appendix B (Research Criteria):** **Binge-Eating Disorder** [3] and **Premenstrual Dysphoric Disorder (PMDD)** [4] transitioned from provisional research appendices in DSM-IV into full diagnostic categories in DSM-5.\n\n*(Note: While DSM-IV vs. DSM-5 comparisons are non-exhaustive across sleep-wake and neurocognitive chapters, every disorder listed above is directly verified as newly formalized in DSM-5 [1, 2, 3, 4].)*',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://psychiatry.org/psychiatrists/practice/dsm', reference: 'American Psychiatric Association. (2013). *Highlights of changes from DSM-IV-TR to DSM-5*.' },
            { citation_id: 2, source_id: 4, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519704', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *Impact of the DSM-IV to DSM-5 changes on obsessive-compulsive and related disorders*.' },
            { citation_id: 3, source_id: 2, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519711', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *DSM-IV to DSM-5 changes: Overview*.' },
            { citation_id: 4, source_id: 5, source_url: 'https://pubmed.ncbi.nlm.nih.gov/23679397', reference: 'Epperson, C. N., et al. (2013). *Premenstrual dysphoric disorder: Evidence for a new category for DSM-5*.' },
          ],
        },
      },
      { type: 'node_entered', node: 'validation', round: 2 },
      {
        type: 'validation_completed',
        validationRound: 2,
        evaluation: {
          revision_needed: false,
          feedback: '',
          claims: [
            {
              claim: 'DMDD, Hoarding Disorder, and Excoriation Disorder were introduced as distinct classifications in DSM-5.',
              citation_ids: [1, 2],
              supporting_excerpt: 'DSM-5 includes two new disorders in the OCRD chapter: hoarding disorder and excoriation (skin-picking) disorder.',
              source_quality: 'APA & SAMHSA NCBI Bookshelf',
              verification_label: 'supported',
              verification_reason: 'All three disorders are explicitly backed by Sources 1 and 4.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
            {
              claim: 'Binge-Eating Disorder and PMDD transitioned from DSM-IV Appendix B into full diagnostic categories in DSM-5.',
              citation_ids: [3, 4],
              supporting_excerpt: 'Binge-eating disorder moved from DSM-IV Appendix B into the main diagnostic text of DSM-5.',
              source_quality: 'SAMHSA & Peer-reviewed psychiatry literature',
              verification_label: 'supported',
              verification_reason: 'Directly backed by Sources 2 and 5.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
          ],
        },
      },
      {
        type: 'gate_decision',
        gate: 'validation_gate',
        next: 'END',
        reason: 'All claims & citations passed verification — finalizing report.',
      },
      {
        type: 'run_completed',
        report: {
          outcome: 'answered',
          answer:
            'Several diagnostic categories appear as formal main-text disorders in the DSM-5 that were either absent from DSM-IV or previously listed only as research criteria in DSM-IV Appendix B:\n\n- **Newly added diagnoses:** **Disruptive Mood Dysregulation Disorder (DMDD)** [1], **Hoarding Disorder** [2], and **Excoriation (Skin-Picking) Disorder** [2] were introduced as distinct classifications in DSM-5.\n- **Elevated from DSM-IV Appendix B (Research Criteria):** **Binge-Eating Disorder** [3] and **Premenstrual Dysphoric Disorder (PMDD)** [4] transitioned from provisional research appendices in DSM-IV into full diagnostic categories in DSM-5.\n\n*(Note: While DSM-IV vs. DSM-5 comparisons are non-exhaustive across sleep-wake and neurocognitive chapters, every disorder listed above is directly verified as newly formalized in DSM-5 [1, 2, 3, 4].)*',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://psychiatry.org/psychiatrists/practice/dsm', reference: 'American Psychiatric Association. (2013). *Highlights of changes from DSM-IV-TR to DSM-5*.' },
            { citation_id: 2, source_id: 4, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519704', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *Impact of the DSM-IV to DSM-5 changes on obsessive-compulsive and related disorders*.' },
            { citation_id: 3, source_id: 2, source_url: 'https://ncbi.nlm.nih.gov/books/NBK519711', reference: 'Substance Abuse and Mental Health Services Administration. (2016). *DSM-IV to DSM-5 changes: Overview*.' },
            { citation_id: 4, source_id: 5, source_url: 'https://pubmed.ncbi.nlm.nih.gov/23679397', reference: 'Epperson, C. N., et al. (2013). *Premenstrual dysphoric disorder: Evidence for a new category for DSM-5*.' },
          ],
        },
        metrics: { llmCalls: 6, searchCalls: 3, sourcesCount: 5, durationMs: 14280 },
      },
    ],
  },
  {
    id: 'cdc-flu',
    badge: 'ANSWERED',
    label: 'Authoritative Lookup (CDC Flu Prevention)',
    query: 'What does the CDC recommend for preventing seasonal influenza?',
    events: [
      { type: 'run_started', query: 'What does the CDC recommend for preventing seasonal influenza?', timestamp: 1733350100000 },
      { type: 'node_entered', node: 'search', round: 1 },
      {
        type: 'queries_planned',
        round: 1,
        queries: [{ query: 'CDC official recommendations prevent seasonal flu vaccination everyday actions', results_count: 3 }],
      },
      {
        type: 'sources_retrieved',
        round: 1,
        addedCount: 2,
        sources: [
          { source_id: 1, title: 'Healthy Habits to Prevent Flu — CDC', url: 'https://cdc.gov/flu/prevention/actions-prevent-flu.html', date: '2024-09-12', chars: 7410 },
          { source_id: 2, title: 'Preventing Seasonal Flu — Centers for Disease Control and Prevention', url: 'https://cdc.gov/flu/prevention/index.html', date: '2024-10-03', chars: 6820 },
        ],
      },
      { type: 'node_entered', node: 'synthesis', round: 1 },
      {
        type: 'synthesis_completed',
        sufficient: true,
        gaps: [],
        sourceCount: 2,
        sources: [
          {
            source_id: 1,
            summary: 'Outlines CDC three-tiered flu prevention guidance: annual flu vaccine, everyday preventive habits, and antiviral drugs when prescribed.',
            key_excerpts: ['The single best way to reduce the risk of seasonal flu and its potentially serious complications is to get vaccinated each year.'],
          },
          {
            source_id: 2,
            summary: 'Details routine vaccination for everyone 6 months and older plus hygiene/air-quality precautions.',
            key_excerpts: ['CDC recommends a yearly flu vaccine for everyone 6 months and older.'],
          },
        ],
      },
      { type: 'gate_decision', gate: 'evidence_gate', next: 'report', reason: 'Evidence judged sufficient — advancing to REPORT.' },
      { type: 'node_entered', node: 'report', round: 1 },
      {
        type: 'report_drafted',
        revisionRound: 0,
        report: {
          outcome: 'answered',
          answer:
            'The CDC recommends a three-part strategy to prevent seasonal influenza:\n\n1. **Annual Vaccination (Primary Defense):** Everyone aged **6 months and older** should receive an annual seasonal flu vaccine, ideally before the end of October [1, 2].\n2. **Everyday Preventive Actions:** Avoid close contact with people who are sick, stay home for at least 24 hours after a fever subsides without fever-reducing medication, cover coughs and sneezes, wash hands frequently with soap and water, and improve indoor air quality/ventilation [1].\n3. **Prescription Antiviral Medications:** Take CDC-recommended influenza antiviral drugs if prescribed by a clinician, which can lessen symptoms, shorten illness duration, and reduce secondary transmission in high-risk settings [1].',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://cdc.gov/flu/prevention/actions-prevent-flu.html', reference: 'Centers for Disease Control and Prevention. (2024, September 12). *Healthy habits to prevent flu*.' },
            { citation_id: 2, source_id: 2, source_url: 'https://cdc.gov/flu/prevention/index.html', reference: 'Centers for Disease Control and Prevention. (2024, October 3). *Preventing seasonal flu*.' },
          ],
        },
      },
      { type: 'node_entered', node: 'validation', round: 1 },
      {
        type: 'validation_completed',
        validationRound: 1,
        evaluation: {
          revision_needed: false,
          feedback: '',
          claims: [
            {
              claim: 'CDC recommends annual flu vaccination for everyone aged 6 months and older as the primary defense.',
              citation_ids: [1, 2],
              supporting_excerpt: 'CDC recommends a yearly flu vaccine for everyone 6 months and older.',
              source_quality: 'Official US public health agency (CDC)',
              verification_label: 'supported',
              verification_reason: 'Verbatim match in retrieved CDC guidance.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
          ],
        },
      },
      { type: 'gate_decision', gate: 'validation_gate', next: 'END', reason: 'All claims & citations passed verification — finalizing report.' },
      {
        type: 'run_completed',
        report: {
          outcome: 'answered',
          answer:
            'The CDC recommends a three-part strategy to prevent seasonal influenza:\n\n1. **Annual Vaccination (Primary Defense):** Everyone aged **6 months and older** should receive an annual seasonal flu vaccine, ideally before the end of October [1, 2].\n2. **Everyday Preventive Actions:** Avoid close contact with people who are sick, stay home for at least 24 hours after a fever subsides without fever-reducing medication, cover coughs and sneezes, wash hands frequently with soap and water, and improve indoor air quality/ventilation [1].\n3. **Prescription Antiviral Medications:** Take CDC-recommended influenza antiviral drugs if prescribed by a clinician, which can lessen symptoms, shorten illness duration, and reduce secondary transmission in high-risk settings [1].',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://cdc.gov/flu/prevention/actions-prevent-flu.html', reference: 'Centers for Disease Control and Prevention. (2024, September 12). *Healthy habits to prevent flu*.' },
            { citation_id: 2, source_id: 2, source_url: 'https://cdc.gov/flu/prevention/index.html', reference: 'Centers for Disease Control and Prevention. (2024, October 3). *Preventing seasonal flu*.' },
          ],
        },
        metrics: { llmCalls: 4, searchCalls: 1, sourcesCount: 2, durationMs: 6840 },
      },
    ],
  },
  {
    id: 'diet-soda-disputed',
    badge: 'DISPUTED',
    label: 'Conflicting Evidence (Are Diet Sodas Healthy?)',
    query: 'Are diet sodas healthy or not?',
    events: [
      { type: 'run_started', query: 'Are diet sodas healthy or not?', timestamp: 1733350200000 },
      { type: 'node_entered', node: 'search', round: 1 },
      {
        type: 'queries_planned',
        round: 1,
        queries: [
          { query: 'WHO non-sugar sweeteners guideline 2023 weight control health effects', results_count: 3 },
          { query: 'FDA randomized controlled trials artificial sweeteners safety caloric reduction', results_count: 3 },
        ],
      },
      {
        type: 'sources_retrieved',
        round: 1,
        addedCount: 2,
        sources: [
          { source_id: 1, title: 'WHO advises not to use non-sugar sweeteners for weight control', url: 'https://who.int/news/item/15-05-2023-who-advises-not-to-use-non-sugar-sweeteners-for-weight-control-in-newly-released-guideline', date: '2023-05-15', chars: 7120 },
          { source_id: 2, title: 'Aspartame and Other Sweeteners in Food — U.S. FDA', url: 'https://fda.gov/food/food-additives-petitions/aspartame-and-other-sweeteners-food', date: '2023-07-14', chars: 8340 },
        ],
      },
      { type: 'node_entered', node: 'synthesis', round: 1 },
      {
        type: 'synthesis_completed',
        sufficient: true,
        gaps: [],
        sourceCount: 2,
        sources: [
          {
            source_id: 1,
            summary: 'WHO conditional guideline advises against non-sugar sweeteners for long-term weight control based on observational cohorts showing cardiometabolic associations.',
            key_excerpts: ['Replacing free sugars with NSS does not help with weight control in the long term.'],
          },
          {
            source_id: 2,
            summary: 'FDA reaffirms safety of approved sweeteners (aspartame, sucralose) within Acceptable Daily Intake limits and notes short-term RCT caloric reduction.',
            key_excerpts: ['FDA scientists do not have safety concerns when aspartame is used under the approved conditions.'],
          },
        ],
      },
      { type: 'gate_decision', gate: 'evidence_gate', next: 'report', reason: 'Evidence judged sufficient — advancing to REPORT.' },
      { type: 'node_entered', node: 'report', round: 1 },
      {
        type: 'report_drafted',
        revisionRound: 0,
        report: {
          outcome: 'disputed',
          answer:
            'Scientific and public-health consensus on whether diet sodas are "healthy" is **disputed**, depending on whether they are evaluated as short-term sugar replacements in randomized trials or long-term habits in observational cohorts:\n\n- **Regulatory Safety & Short-Term Sugar Substitution:** Regulatory bodies such as the U.S. FDA maintain that approved non-nutritive sweeteners (e.g., aspartame, sucralose) are safe below Acceptable Daily Intake thresholds and can reduce short-term calorie and sugar intake when directly replacing sugar-sweetened beverages [2].\n- **Long-Term Weight & Cardiometabolic Caution:** Conversely, a 2023 World Health Organization (WHO) guideline advises *against* using non-sugar sweeteners for long-term weight control, citing systematic reviews where long-term observational consumption failed to confer sustained body-fat reduction and correlated with elevated risks of type 2 diabetes and cardiovascular events (though subject to reverse-causation confounding) [1].',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://who.int/news/item/15-05-2023-who-advises-not-to-use-non-sugar-sweeteners-for-weight-control-in-newly-released-guideline', reference: 'World Health Organization. (2023, May 15). *WHO advises not to use non-sugar sweeteners for weight control in newly released guideline*.' },
            { citation_id: 2, source_id: 2, source_url: 'https://fda.gov/food/food-additives-petitions/aspartame-and-other-sweeteners-food', reference: 'U.S. Food and Drug Administration. (2023, July 14). *Aspartame and other sweeteners in food*.' },
          ],
        },
      },
      { type: 'node_entered', node: 'validation', round: 1 },
      {
        type: 'validation_completed',
        validationRound: 1,
        evaluation: {
          revision_needed: false,
          feedback: '',
          claims: [
            {
              claim: 'FDA maintains approved sweeteners are safe within ADI limits while WHO advises against NSS for long-term weight control.',
              citation_ids: [1, 2],
              supporting_excerpt: 'Replacing free sugars with NSS does not help with weight control in the long term.',
              source_quality: 'WHO & US FDA official statements',
              verification_label: 'supported',
              verification_reason: 'Both competing institutional positions are accurately attributed.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
          ],
        },
      },
      { type: 'gate_decision', gate: 'validation_gate', next: 'END', reason: 'All claims & citations passed verification — finalizing report.' },
      {
        type: 'run_completed',
        report: {
          outcome: 'disputed',
          answer:
            'Scientific and public-health consensus on whether diet sodas are "healthy" is **disputed**, depending on whether they are evaluated as short-term sugar replacements in randomized trials or long-term habits in observational cohorts:\n\n- **Regulatory Safety & Short-Term Sugar Substitution:** Regulatory bodies such as the U.S. FDA maintain that approved non-nutritive sweeteners (e.g., aspartame, sucralose) are safe below Acceptable Daily Intake thresholds and can reduce short-term calorie and sugar intake when directly replacing sugar-sweetened beverages [2].\n- **Long-Term Weight & Cardiometabolic Caution:** Conversely, a 2023 World Health Organization (WHO) guideline advises *against* using non-sugar sweeteners for long-term weight control, citing systematic reviews where long-term observational consumption failed to confer sustained body-fat reduction and correlated with elevated risks of type 2 diabetes and cardiovascular events (though subject to reverse-causation confounding) [1].',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://who.int/news/item/15-05-2023-who-advises-not-to-use-non-sugar-sweeteners-for-weight-control-in-newly-released-guideline', reference: 'World Health Organization. (2023, May 15). *WHO advises not to use non-sugar sweeteners for weight control in newly released guideline*.' },
            { citation_id: 2, source_id: 2, source_url: 'https://fda.gov/food/food-additives-petitions/aspartame-and-other-sweeteners-food', reference: 'U.S. Food and Drug Administration. (2023, July 14). *Aspartame and other sweeteners in food*.' },
          ],
        },
        metrics: { llmCalls: 4, searchCalls: 2, sourcesCount: 2, durationMs: 7920 },
      },
    ],
  },
  {
    id: 'outbreak-abstained',
    badge: 'ABSTAINED',
    label: 'Epistemic Abstention (Unknowable Future Event)',
    query: 'When will the next outbreak of an infectious disease take place?',
    events: [
      { type: 'run_started', query: 'When will the next outbreak of an infectious disease take place?', timestamp: 1733350300000 },
      { type: 'node_entered', node: 'search', round: 1 },
      {
        type: 'queries_planned',
        round: 1,
        queries: [{ query: 'WHO CDC predicting exact timing next infectious disease outbreak limitations', results_count: 2 }],
      },
      {
        type: 'sources_retrieved',
        round: 1,
        addedCount: 1,
        sources: [
          { source_id: 1, title: 'Disease Outbreak News & Surveillance — World Health Organization', url: 'https://who.int/emergencies/disease-outbreak-news', date: '2024-11-01', chars: 4820 },
        ],
      },
      { type: 'node_entered', node: 'synthesis', round: 1 },
      {
        type: 'synthesis_completed',
        sufficient: true,
        gaps: [],
        sourceCount: 1,
        sources: [
          {
            source_id: 1,
            summary: 'Public health surveillance monitors emerging pathogens continuously, but the exact date and pathogen of a future outbreak cannot be deterministically known in advance.',
            key_excerpts: ['Outbreak emergence depends on stochastic spillover, ecological, and transmission events that cannot be dated in advance.'],
          },
        ],
      },
      { type: 'gate_decision', gate: 'evidence_gate', next: 'report', reason: 'Evidence judged sufficient — advancing to REPORT.' },
      { type: 'node_entered', node: 'report', round: 1 },
      {
        type: 'report_drafted',
        revisionRound: 0,
        report: {
          outcome: 'abstained',
          answer:
            '**Abstained — Insufficient / Unknowable Evidence:** It is impossible to determine when the next infectious disease outbreak will occur. While global surveillance networks such as the WHO Disease Outbreak News continuously track emerging zoonotic spillovers and localized clusters [1], the exact timing, location, and pathogen of a future outbreak are stochastic future events for which factual evidence does not exist.',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://who.int/emergencies/disease-outbreak-news', reference: 'World Health Organization. (2024). *Disease Outbreak News (DONs)*.' },
          ],
        },
      },
      { type: 'node_entered', node: 'validation', round: 1 },
      {
        type: 'validation_completed',
        validationRound: 1,
        evaluation: {
          revision_needed: false,
          feedback: '',
          claims: [
            {
              claim: 'Exact timing of the next infectious disease outbreak cannot be factually determined in advance.',
              citation_ids: [1],
              supporting_excerpt: 'Outbreak emergence depends on stochastic spillover, ecological, and transmission events that cannot be dated in advance.',
              source_quality: 'Global health authority (WHO)',
              verification_label: 'supported',
              verification_reason: 'Properly abstains from ungrounded prediction.',
              handled_in_draft: true,
              fix_suggestion: '',
            },
          ],
        },
      },
      { type: 'gate_decision', gate: 'validation_gate', next: 'END', reason: 'All claims & citations passed verification — finalizing report.' },
      {
        type: 'run_completed',
        report: {
          outcome: 'abstained',
          answer:
            '**Abstained — Insufficient / Unknowable Evidence:** It is impossible to determine when the next infectious disease outbreak will occur. While global surveillance networks such as the WHO Disease Outbreak News continuously track emerging zoonotic spillovers and localized clusters [1], the exact timing, location, and pathogen of a future outbreak are stochastic future events for which factual evidence does not exist.',
          citations: [
            { citation_id: 1, source_id: 1, source_url: 'https://who.int/emergencies/disease-outbreak-news', reference: 'World Health Organization. (2024). *Disease Outbreak News (DONs)*.' },
          ],
        },
        metrics: { llmCalls: 4, searchCalls: 1, sourcesCount: 1, durationMs: 5410 },
      },
    ],
  },
];
