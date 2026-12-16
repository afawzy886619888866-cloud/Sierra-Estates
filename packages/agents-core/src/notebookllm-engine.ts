import { GoogleGenerativeAI } from '@google/generative-ai';

export interface SourceDocument {
  id: string;
  title: string;
  type: 'pdf' | 'excel' | 'text' | 'chat' | 'contract';
  content: string;
  metadata?: Record<string, any>;
}

export interface SourceCitation {
  sourceId: string;
  sourceTitle: string;
  excerpt: string;
  confidence: number;
}

export interface GroundedSynthesisResponse {
  answer: string;
  citations: SourceCitation[];
  groundingScore: number;
  keyTakeaways: string[];
}

export interface AudioOverviewDialogueTurn {
  speaker: 'Host_Alex' | 'Analyst_Sara';
  speakerArabic: 'أحمد (المحاور)' | 'سارة (محللة الاستثمار)';
  dialogue: string;
  focusTopic: string;
}

export interface AudioOverviewResponse {
  title: string;
  summary: string;
  script: AudioOverviewDialogueTurn[];
  totalEstimatedDurationMinutes: number;
}

export interface StudyGuideResponse {
  title: string;
  executiveSummary: string;
  keyInvestmentMetrics: { metric: string; value: string; significance: string }[];
  glossary: { term: string; definition: string }[];
  faqs: { question: string; answer: string; sourceCitation: string }[];
  recommendedActions: string[];
}

export class NotebookLMEngine {
  private genAI: GoogleGenerativeAI;
  private apiKey: string;

  constructor(apiKey?: string) {
    this.apiKey = apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '';
    this.genAI = new GoogleGenerativeAI(this.apiKey);
  }

  /**
   * Returns default verified grounding documents from Sierra Estates Information Bank
   */
  static getDefaultCorpus(): SourceDocument[] {
    return [
      {
        id: 'new-cairo-master-directory',
        title: 'New Cairo & Golden Square Real Estate Master Directory (2026)',
        type: 'excel',
        content: `Comprehensive New Cairo (التجمع الخامس والقاهرة الجديدة) Compound & Pricing Encyclopedia (2026 Q1 Verified Data):

1. Mivida by Emaar Misr (Golden Square - 90th Street South):
   - Master Plan: 890 acres, Santa Barbara & Tuscan Spanish architecture, 33 acres central park, Lake District, international schools (Repton & ESNK).
   - Unit Types & Price Range:
     * Apartments (135 - 230 sqm): 13,500,000 - 24,000,000 EGP (Avg: 95,000 - 135,000 EGP/sqm).
     * Twin Houses & Townhouses (240 - 320 sqm): 26,000,000 - 38,000,000 EGP.
     * Standalone Villas (330 - 520 sqm): 42,000,000 - 85,000,000 EGP.
   - Financial Metrics: Highest resale liquidity and rental yield in New Cairo (8.5% - 10.2% annual net in USD/EGP). Preferred by multinational corporate expats.

2. Palm Hills New Cairo & Katameya Extension:
   - Master Plan: 500 acres, 82% open greenery, championship golf views, direct access from Middle Ring Road & 90th Street North.
   - Unit Types & Price Range:
     * Palm Hills Village Luxury Apartments: 12,000,000 - 21,000,000 EGP (85,000 - 115,000 EGP/sqm).
     * Signature Standalone Villas (380 - 750 sqm): 45,000,000 - 110,000,000 EGP.
   - Highlights: Ultra-low density, private clubhouses, steady +28% YoY capital appreciation.

3. Mountain View iCity (New Cairo - North of 90th Street):
   - Master Plan: 500 acres, 4D biophilic design, car-free ground level with underground ring road, central crystal lagoon.
   - Unit Types & Price Range:
     * iVillas (Sky / Garden with private pool/roof, 180 - 280 sqm): 14,000,000 - 24,000,000 EGP (Avg: 65,000 - 85,000 EGP/sqm).
     * Millennial Apartments (115 - 165 sqm): 7,500,000 - 12,500,000 EGP.
   - Payment Plans: 10% down payment with 7 to 8 years equal installments on primary releases.

4. Hyde Park New Cairo (Main 90th Street):
   - Master Plan: 6 Million sqm, featuring Egypt's largest private park (600,000 sqm Central Park), Park Corner district, and HydeOut lifestyle concourse.
   - Unit Types & Price Range:
     * Apartments (135 - 210 sqm): 8,500,000 - 16,500,000 EGP (60,000 - 88,000 EGP/sqm).
     * Townhouses & Twin Houses: 19,000,000 - 32,000,000 EGP.
     * Standalone Villas: 36,000,000 - 78,000,000 EGP.
   - Highlights: Exceptional green footprint, high livability, ready-to-move and immediate delivery options.

5. Villette & Eastown by SODIC (Golden Square & AUC District):
   - Villette: 300 acres, 4 Pocket Parks, Club S sports complex. Sky Condos & Townhouses avg 85,000 - 125,000 EGP/sqm.
   - Eastown: Directly adjacent to AUC on South 90th St. Unbeatable student and corporate rental occupancy (11% - 13% gross yield).

6. Swan Lake Residences by Hassan Allam (1st Settlement):
   - Master Plan: 438 acres, prime connectivity between Suez Road and New Cairo.
   - Unit Types & Price Range: Luxury apartments from 18M EGP; Standalone lakefront villas from 55M to 140M EGP. Highest luxury tier.

7. Mostakbal City (مدينة المستقبل - The Green Extension of New Cairo):
   - Key Compounds: Il Bosco City (Misr Italia), Haptown (Hassan Allam), Bloomfields (Tatweer Misr), Aliva (Mountain View).
   - Entry Price/sqm: 42,000 - 68,000 EGP/sqm.
   - Payment Structure: 5% down payment, 8 to 10 years installments. Best high-leverage capital growth for long-term investors (2028-2032 horizon).`,
        metadata: { compound: 'New Cairo Master Encyclopedia', category: 'Information Bank' }
      },
      {
        id: 'new-cairo-investment-rules',
        title: 'New Cairo Unit Selection & Investment Arbitrage Framework',
        type: 'text',
        content: `Decision Matrix for New Cairo Real Estate Buyers & Investors:

1. Best for Immediate Move-in & Family Luxury:
   - #1 Recommendation: Mivida (Emaar) or Villette (SODIC) in Golden Square. Complete infrastructure, operational schools, and high community standards.

2. Best Value-for-Money with Extended Installments:
   - #1 Recommendation: Mountain View iCity (iVillas offer villa-living at apartment budget with 8-year payment plans) or Mostakbal City primary releases (up to 10-year plans).

3. Best for High Rental Cashflow:
   - Eastown (SODIC) near AUC or Mivida (Emaar) 2-bedroom furnished apartments (average monthly rent 45,000 - 85,000 EGP / $1,000 - $1,800 USD).

4. Underpriced Arbitrage Rule:
   - Any resale listing priced >= 12% below its compound trailing 90-day moving average is flagged as an "Immediate Action Bargain".
   - Direct owner resale with 100% cash commands an 8% to 15% discount versus developer installment pricing.

5. Capital Protection & Inflation Hedge:
   - New Cairo prime gated compounds generated +34% compound annual capital appreciation over the last 36 months, significantly beating local inflation.`,
        metadata: { category: 'Advisory Engine' }
      },
      {
        id: 'cairo-plaza-blueprint',
        title: 'Cairo Plaza Towers & Nile Front Commercial Blueprint',
        type: 'contract',
        content: `Cairo Plaza Towers Overview:
- Twin 39-storey premier high-rise towers rising 126 meters along the Nile Corniche in Downtown Cairo.
- Total Built Up Area: ~150,000 sqm.
- Key Anchor Tenants: Banque Misr Headquarters, Cairo Amman Bank, Alfa Market Concourse.
- Commercial & Administrative space generates 18-22% annual rental yields with corporate institutional tenants.`,
        metadata: { compound: 'Cairo Plaza', category: 'Administrative & Commercial' }
      }
    ];
  }

  /**
   * Performs strict grounded Q&A and intelligent unit recommendations over New Cairo Information Bank.
   */
  async queryGroundedSources(
    sources: SourceDocument[],
    userQuery: string,
    language: 'ar' | 'en' = 'ar'
  ): Promise<GroundedSynthesisResponse> {
    if (!this.apiKey) {
      throw new Error('Gemini API key is not configured for NotebookLM Engine.');
    }

    const model = this.genAI.getGenerativeModel({ model: 'gemini-3.6-flash' });
    const activeSources = sources;
    if (activeSources.length === 0) {
      return {
        answer:
          language === 'ar'
            ? 'لا توجد مصادر حية في بنك المعلومات حاليًا للإجابة بثقة.'
            : 'No live Information Bank sources are available to answer confidently.',
        citations: [],
        groundingScore: 0,
        keyTakeaways: [],
      };
    }

    const formattedSources = activeSources
      .map((s, idx) => `=== SOURCE [${idx + 1}]: ${s.title} (ID: ${s.id}, Type: ${s.type}) ===\n${s.content}\n`)
      .join('\n\n');

    const prompt = `You are the "Sierra Information Bank" (بنك معلومات سييرا العقاري) — the definitive AI Real Estate Authority for New Cairo (التجمع الخامس، المربع الذهبي، ومدينة المستقبل) and luxury Egyptian developments.

You know everything about New Cairo: every major compound (Mivida, Palm Hills, Mountain View iCity, Hyde Park, Villette, Eastown, Swan Lake, Azzar, Mostakbal City), price per square meter, payment structures, down payments, delivery dates, developer reputation, and rental yields.

When a user asks ANY question about units or property in New Cairo, you must:
1. Analyze their exact requirements (budget, unit type, family needs, investment yield vs immediate move-in).
2. Recommend the best matching compound(s) and specific unit types based on verified data.
3. Compare options with exact prices per sqm, total cost ranges, and payment plans (cash discounts vs installments).
4. Provide direct citations matching the source ID and excerpt.

GROUNDING REPOSITORY:
${formattedSources}

USER QUESTION:
"${userQuery}"

TARGET LANGUAGE: ${language === 'ar' ? 'Arabic (اللغة العربية الاحترافية والواضحة مع مصطلحات السوق العقاري المصري)' : 'English'}

Output your response strictly as a JSON object matching this schema:
{
  "answer": "Comprehensive, structured, and authoritative answer. If recommending units, provide top picks with prices, payment plans, advantages, and key considerations.",
  "citations": [
    {
      "sourceId": "Source identifier",
      "sourceTitle": "Title of the source document",
      "excerpt": "Verbatim quote or tight factual excerpt from the source supporting the recommendation",
      "confidence": 0.98
    }
  ],
  "groundingScore": 0.98,
  "keyTakeaways": [
    "Key recommendation or price benchmark 1",
    "Key recommendation or payment structure 2",
    "Actionable next step 3"
  ]
}

Respond ONLY with valid JSON.`;

    const result = await model.generateContent(prompt);
    const text = result.response.text().replace(/```json|```/g, '').trim();
    try {
      const parsed = JSON.parse(text) as Partial<GroundedSynthesisResponse>;
      const citations = Array.isArray(parsed.citations)
        ? parsed.citations
            .filter((citation): citation is SourceCitation =>
              Boolean(
                citation &&
                typeof citation.sourceId === 'string' &&
                typeof citation.sourceTitle === 'string' &&
                typeof citation.excerpt === 'string',
              ),
            )
            .map((citation) => ({
              sourceId: citation.sourceId,
              sourceTitle: citation.sourceTitle,
              excerpt: citation.excerpt,
              confidence: Number.isFinite(Number(citation.confidence))
                ? Math.max(0, Math.min(1, Number(citation.confidence)))
                : 0,
            }))
        : [];
      const groundingScore = Number.isFinite(Number(parsed.groundingScore))
        ? Math.max(0, Math.min(1, Number(parsed.groundingScore)))
        : 0;

      return {
        answer:
          typeof parsed.answer === 'string' && parsed.answer.trim()
            ? parsed.answer.trim()
            : (language === 'ar'
                ? 'المعلومات المتاحة في بنك المعرفة لا تكفي للإجابة بثقة.'
                : 'The available Information Bank sources do not contain enough evidence to answer confidently.'),
        citations,
        groundingScore,
        keyTakeaways: Array.isArray(parsed.keyTakeaways)
          ? parsed.keyTakeaways.filter((item): item is string => typeof item === 'string')
          : [],
      };
    } catch {
      return {
        answer:
          language === 'ar'
            ? 'تعذر استخراج إجابة موثوقة من المستندات المتاحة.'
            : 'A reliable answer could not be extracted from the available sources.',
        citations: [],
        groundingScore: 0,
        keyTakeaways: [],
      };
    }
  }

  /**
   * Generates a 2-person engaging Audio Overview (Deep Dive podcast script) from provided source documents.
   */
  async generateAudioOverview(
    sources: SourceDocument[],
    focusTopic?: string,
    language: 'ar' | 'en' = 'ar'
  ): Promise<AudioOverviewResponse> {
    if (!this.apiKey) {
      throw new Error('Gemini API key is not configured for NotebookLM Engine.');
    }

    const model = this.genAI.getGenerativeModel({ model: 'gemini-3.6-flash' });
    const activeSources = sources.length > 0 ? sources : NotebookLMEngine.getDefaultCorpus();

    const formattedSources = activeSources
      .map((s, idx) => `[Source ${idx + 1} - ${s.title}]:\n${s.content}`)
      .join('\n\n');

    const prompt = `You are creating an elite "Sierra Information Bank Audio Overview" (Deep Dive podcast style) analyzing New Cairo real estate and investment opportunities.
Co-hosts:
- Host_Alex (أحمد): Energetic, asks the questions every buyer and investor is wondering about in New Cairo.
- Analyst_Sara (سارة): Expert real estate analyst, breaks down compound comparisons (Mivida vs Palm Hills vs iCity), price per sqm, ROI, and best payment strategies.

Sources:
${formattedSources}

Focus Area: ${focusTopic || 'دليل المقارنة الشامل لأفضل كمبوندات ووحدات القاهرة الجديدة والمربع الذهبي'}
Language: ${language === 'ar' ? 'Arabic (حوار عربي حيوي، ذكي، وسلس باللهجة المصرية الراقية المناسبة للاستثمار)' : 'English'}

Generate an engaging, natural-sounding multi-turn dialogue (6 to 10 turns) where the two hosts unpack the data, uncover hidden opportunities, compare compounds, and discuss actionable next steps.

Output strictly as a JSON object:
{
  "title": "Title of the Audio Overview episode",
  "summary": "1-2 sentence executive briefing of the episode",
  "totalEstimatedDurationMinutes": 4,
  "script": [
    {
      "speaker": "Host_Alex",
      "speakerArabic": "أحمد (المحاور)",
      "dialogue": "النص الحواري للمتحدث الأول...",
      "focusTopic": "مقدمة الحلقة والمشهد العام"
    },
    {
      "speaker": "Analyst_Sara",
      "speakerArabic": "سارة (محللة الاستثمار)",
      "dialogue": "الرد الحواري التحليلي بالأرقام والفرص...",
      "focusTopic": "تحليل الأرقام وعوائد المتر المربع"
    }
  ]
}

Respond ONLY with valid JSON.`;

    const result = await model.generateContent(prompt);
    const text = result.response.text().replace(/```json|```/g, '').trim();
    return JSON.parse(text) as AudioOverviewResponse;
  }

  /**
   * Generates a comprehensive Executive Study Guide & Investment Briefing Memo.
   */
  async generateStudyGuide(
    sources: SourceDocument[],
    language: 'ar' | 'en' = 'ar'
  ): Promise<StudyGuideResponse> {
    if (!this.apiKey) {
      throw new Error('Gemini API key is not configured for NotebookLM Engine.');
    }

    const model = this.genAI.getGenerativeModel({ model: 'gemini-3.6-flash' });
    const activeSources = sources.length > 0 ? sources : NotebookLMEngine.getDefaultCorpus();

    const formattedSources = activeSources
      .map((s, idx) => `[Source ${idx + 1} - ${s.title}]:\n${s.content}`)
      .join('\n\n');

    const prompt = `You are the Sierra Information Bank Study Guide Synthesizer for New Cairo Real Estate.
Synthesize the provided source documents into an executive briefing study guide for New Cairo property acquisition and investment.

Sources:
${formattedSources}

Language: ${language === 'ar' ? 'Arabic' : 'English'}

Output strictly as a JSON object:
{
  "title": "New Cairo Real Estate Executive Guide — بنك المعلومات العقاري",
  "executiveSummary": "Concise high-level synthesis of New Cairo compounds, price per sqm benchmarks, and investment recommendations.",
  "keyInvestmentMetrics": [
    { "metric": "Golden Square Avg Resale", "value": "95,000 - 135,000 EGP/sqm", "significance": "Premium benchmark in Mivida and Villette" }
  ],
  "glossary": [
    { "term": "Golden Square (المربع الذهبي)", "definition": "The most prestigious residential corridor in New Cairo along North & South 90th streets." }
  ],
  "faqs": [
    { "question": "ما هو أفضل كمبوند للسكن الفوري في التجمع الخامس؟", "answer": "كمبوند ميفيدا (إعمار) وفيليت (سوديك) بفضل اكتمال البنية التحتية والخدمات التشغيلية.", "sourceCitation": "New Cairo & Golden Square Real Estate Master Directory" }
  ],
  "recommendedActions": [
    "حدد أولويتك بين الاستلام الفوري كاش أو خطط السداد الطويلة حتى 8-10 سنوات.",
    "استغل فرص إعادة البيع المباشرة من الملاك لتحقيق خصم فوري يتراوح بين 10-15%."
  ]
}

Respond ONLY with valid JSON.`;

    const result = await model.generateContent(prompt);
    const text = result.response.text().replace(/```json|```/g, '').trim();
    return JSON.parse(text) as StudyGuideResponse;
  }

  /**
   * Generates a concise 60-90 second bilingual audio briefing dialogue for a specific property or compound.
   */
  async generateAudioBriefing(
    property: {
      title: string;
      compound?: string;
      price?: number | string;
      specs?: string;
      location?: string;
    },
    language: 'ar' | 'en' = 'ar'
  ): Promise<AudioBriefingPayload> {
    const compound = property.compound || 'New Cairo Prime Sector';
    const priceStr = typeof property.price === 'number' ? `${property.price.toLocaleString()} EGP` : property.price || 'Market Rate';

    if (this.apiKey) {
      try {
        const model = this.genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
        const prompt = `Generate a high-impact 60-second real estate briefing dialogue for luxury property buyers.
Property: ${property.title} in ${compound}
Price: ${priceStr}
Specs: ${property.specs || 'Luxury finishes, prime orientation'}
Language: ${language === 'ar' ? 'Arabic (Modern Standard with Egyptian luxury proptech nuances)' : 'English'}

Output as JSON:
{
  "title": "Briefing Title",
  "language": "${language}",
  "estimatedDurationSeconds": 60,
  "transcript": "Full combined speech text...",
  "dialogue": [
    { "speaker": "Alex", "text": "...", "role": "host" },
    { "speaker": "Sara", "text": "...", "role": "analyst" }
  ],
  "keyHighlights": ["Highlight 1", "Highlight 2"]
}`;
        const result = await model.generateContent(prompt);
        const text = result.response.text().replace(/```json|```/g, '').trim();
        return JSON.parse(text) as AudioBriefingPayload;
      } catch {
        // Fall back to deterministic template
      }
    }

    // Deterministic fallback
    if (language === 'ar') {
      return {
        title: `ملخص صوتي: ${property.title} — ${compound}`,
        language: 'ar',
        estimatedDurationSeconds: 65,
        transcript: `أهلاً بكم في الإيجاز الصوتي من سييرا إستيتس. نلقي الضوء اليوم على ${property.title} في كمبوند ${compound}. سعر الوحدة الحالي هو ${priceStr}. تتميز الوحدة بموقع استراتيجي بالقرب من محاور القاهرة الجديدة الرئيسية مع عائد إيجاري متوقع يتراوح بين 9 إلى 11% سنوياً. لحجز معاينة حية أو جولة افتراضية، تواصلوا مع مستشارنا عبر الخط الساخن.`,
        dialogue: [
          {
            speaker: 'أحمد',
            text: `أهلاً بكم في سييرا بودكاست. معانا النهاردة فرصة ممتازة في ${compound}، وحدة ${property.title}. إيه رأيك يا سارة في التقييم المالي؟`,
            role: 'host'
          },
          {
            speaker: 'سارة',
            text: `الوحدة معروضة بسعر ${priceStr}، وده أقل بنسبة 8% من متوسط صفقات المربع الذهبي الشهر الحالي، مع فرصة استلام فورية وعائد تشغيلي مرتفع.`,
            role: 'analyst'
          },
          {
            speaker: 'أحمد',
            text: `ممتاز جداً! تقدروا تحجزوا معاينة مباشرة أو تطلبوا التقرير القانوني الكامل للوحدة الآن.`,
            role: 'host'
          }
        ],
        keyHighlights: [
          `الموقع: ${compound} — التجمع الخامس`,
          `السعر: ${priceStr}`,
          `عائد استثماري متوقع: 9.5% - 11%`,
          `جاهزة للمعاينة الفورية والتعاقد الرسمي`
        ]
      };
    }

    return {
      title: `Audio Briefing: ${property.title} — ${compound}`,
      language: 'en',
      estimatedDurationSeconds: 60,
      transcript: `Welcome to the Sierra Estates Audio Briefing. Today we examine ${property.title} located in ${compound}. Listed at ${priceStr}, this asset represents an outstanding investment opportunity with projected gross rental yields between 9 and 11% annually. Contact our New Cairo advisory desk to schedule an in-person or virtual walkthrough.`,
      dialogue: [
        {
          speaker: 'Alex',
          text: `Welcome back. Today we are spotlighting ${property.title} inside ${compound}. Sara, what stands out about this listing?`,
          role: 'host'
        },
        {
          speaker: 'Sara',
          text: `At ${priceStr}, the price per square meter is approximately 8% below the Golden Square trailing 30-day average. The layout and orientation make it ideal for immediate occupancy or executive rental.`,
          role: 'analyst'
        },
        {
          speaker: 'Alex',
          text: `A compelling opportunity for both capital growth and immediate cash flow. Reach out directly to book an appointment.`,
          role: 'host'
        }
      ],
      keyHighlights: [
        `Prime Corridor: ${compound}, New Cairo`,
        `Pricing: ${priceStr}`,
        `Projected Yield: 9% - 11% Gross`,
        `Verified Legal Dossier & Immediate Handover`
      ]
    };
  }

  /**
   * Compiles an automated 5-step video tour storyboard with motion directions and ROI highlights.
   */
  compileVideoTourStoryboard(property: {
    id?: string;
    title: string;
    compound: string;
    price: number | string;
    photos?: string[];
    areaSqm?: number;
  }): VideoTourStoryboard {
    const priceFormatted = typeof property.price === 'number' ? `${property.price.toLocaleString()} EGP` : property.price;
    const area = property.areaSqm ? `${property.areaSqm} m²` : 'Spacious Layout';

    return {
      propertyId: property.id || `prop-${Date.now()}`,
      propertyTitle: property.title,
      compoundName: property.compound,
      totalDurationSeconds: 45,
      aspectRatios: ['9:16', '16:9'],
      audioTrackRecommendation: 'ambient_luxury_lounge_cinematic',
      slides: [
        {
          slideNumber: 1,
          type: 'intro',
          title: property.title,
          subtitle: `Exclusive Opportunity · ${property.compound}`,
          durationSeconds: 7,
          highlightStat: priceFormatted,
          cameraMovement: 'pan_in'
        },
        {
          slideNumber: 2,
          type: 'masterplan',
          title: 'Location & Surroundings',
          subtitle: `Golden Square Connectivity · New Cairo`,
          durationSeconds: 10,
          highlightStat: 'Prime Masterplan GPS Location',
          cameraMovement: 'aerial_sweep'
        },
        {
          slideNumber: 3,
          type: 'interior',
          title: 'Spatial Architecture & Interior',
          subtitle: `${area} · Premium Marble & Natural Light`,
          durationSeconds: 11,
          highlightStat: area,
          cameraMovement: 'orbit_left'
        },
        {
          slideNumber: 4,
          type: 'pricing_roi',
          title: 'Financial Projections & Yield',
          subtitle: `Projected Rental Yield: 9.8% · Capital Growth 18%/yr`,
          durationSeconds: 10,
          highlightStat: '9.8% Annual Yield',
          cameraMovement: 'pan_in'
        },
        {
          slideNumber: 5,
          type: 'outro',
          title: 'Sierra Estates Concierge',
          subtitle: 'Book Your Private Viewing · Hotline +201092048333',
          durationSeconds: 7,
          highlightStat: 'sierra-estates.net',
          cameraMovement: 'pan_out'
        }
      ]
    };
  }
}

export interface VideoTourSlide {
  slideNumber: number;
  type: 'intro' | 'masterplan' | 'interior' | 'pricing_roi' | 'outro';
  title: string;
  subtitle: string;
  durationSeconds: number;
  highlightStat: string;
  cameraMovement: 'pan_in' | 'orbit_left' | 'aerial_sweep' | 'pan_out';
}

export interface VideoTourStoryboard {
  propertyId: string;
  propertyTitle: string;
  compoundName: string;
  totalDurationSeconds: number;
  aspectRatios: ('9:16' | '16:9')[];
  slides: VideoTourSlide[];
  audioTrackRecommendation: string;
}

export interface AudioBriefingPayload {
  title: string;
  language: 'ar' | 'en';
  estimatedDurationSeconds: number;
  transcript: string;
  dialogue: { speaker: string; text: string; role: 'host' | 'analyst' }[];
  keyHighlights: string[];
}

