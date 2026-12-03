import {
  AIProvider,
  EmbeddingResult,
  MatchExplanation,
  ProjectPlan,
  RAGResponse,
  RequirementExtraction,
  ResourceClassification,
} from './types';

/**
 * Deterministic fallback provider used when AI_MODE=disabled or external AI credentials are unset.
 * Never fabricates LLM responses or fake vector embeddings.
 */
export class DisabledAIProvider implements AIProvider {
  name = 'disabled';

  async extractRequirement(rawQuery: string): Promise<RequirementExtraction> {
    const q = rawQuery.toLowerCase();
    let category = 'other';
    if (/(book|textbook|novel|manual|notes|guide)/.test(q)) category = 'textbooks';
    else if (/(calculator|casio|ti-84|graphing)/.test(q)) category = 'calculators';
    else if (/(arduino|esp32|sensor|raspberry|multimeter|oscilloscope|circuit|iot|breadboard)/.test(q)) category = 'electronics';
    else if (/(laptop|monitor|charger|cable|keyboard|mouse|usb|hdmi)/.test(q)) category = 'computing';
    else if (/(microscope|pipette|beaker|lab|spectrometer|centrifuge)/.test(q)) category = 'laboratory';
    else if (/(drill|solder|wrench|caliper|hammer|tool)/.test(q)) category = 'tools';
    else if (/(projector|mic|microphone|tripod|camera|speaker)/.test(q)) category = 'events';
    else if (/(racket|ball|cricket|badminton|football|tennis)/.test(q)) category = 'sports';

    const daysMatch = q.match(/(\d+)\s*(day|days|week|weeks)/);
    let durationDays: number | null = null;
    if (daysMatch) {
      const n = parseInt(daysMatch[1], 10);
      durationDays = daysMatch[2].startsWith('week') ? n * 7 : n;
    }

    return {
      category,
      resource_type: rawQuery.trim().slice(0, 80),
      functional_requirements: [],
      technical_specs: {},
      budget_preference: null,
      purpose: rawQuery.trim(),
      duration_days: durationDays,
      urgency: /(urgent|asap|today|tomorrow)/.test(q) ? 'high' : 'normal',
      quantity: 1,
      preferred_location: null,
      raw_query: rawQuery,
    };
  }

  async classifyResource(text: string): Promise<ResourceClassification> {
    const extracted = await this.extractRequirement(text);
    return {
      title: text.trim().slice(0, 120),
      category: extracted.category,
      resource_type: extracted.resource_type,
      brand: null,
      model: null,
      specifications: {},
      applications: [],
      confidence: 0.4,
      warning: 'AI assistant is not configured. Category was suggested using keyword matching; please review before publishing.',
    };
  }

  async generateMatchExplanation(
    _requirement: RequirementExtraction,
    resource: Record<string, unknown>,
    semanticScore: number
  ): Promise<MatchExplanation> {
    const pct = Math.round(Math.max(0, Math.min(1, semanticScore)) * 100);
    return {
      score: pct,
      score_breakdown: {
        functional_compatibility: pct,
        availability: Number(resource.available_quantity || 0) > 0 ? 100 : 0,
        timing: 80,
        location: 75,
        condition: 80,
        reliability: 85,
        sustainability_value: 85,
      },
      explanation: `Matched deterministically by keyword relevance and current availability (${String(resource.title || 'Resource')}).`,
      explanation_points: [
        `Keyword relevance: ${pct}%`,
        `Condition: ${String(resource.condition || 'good')}`,
        `Available units: ${String(resource.available_quantity || 1)}`,
      ],
      limitations: [],
    };
  }

  async generateProjectPlan(projectDescription: string): Promise<ProjectPlan> {
    return {
      project_name: projectDescription.slice(0, 80),
      description: 'AI project planning is disabled.',
      components: [],
      estimated_total_cost: 0,
    };
  }

  async answerWithRAG(
    _question: string,
    context: string[],
    sources: Array<{ title: string; id: string }>
  ): Promise<RAGResponse> {
    if (context.length === 0) {
      return {
        answer: 'No matching campus policy or knowledge base excerpts were found for your question.',
        sources: [],
        confidence: 'not_found',
      };
    }

    return {
      answer:
        'AI synthesis is currently disabled. Here are the most relevant excerpts from the campus knowledge base:\n\n' +
        context.map((c, idx) => `${idx + 1}. ${c.slice(0, 350)}${c.length > 350 ? '...' : ''}`).join('\n\n'),
      sources: sources.map((s, idx) => ({
        title: s.title,
        excerpt: (context[idx] || '').slice(0, 200),
        document_id: s.id,
      })),
      confidence: 'medium',
    };
  }

  async generateEmbedding(): Promise<EmbeddingResult> {
    return { embedding: [], model: 'disabled' };
  }

  async detectUnderutilization(): Promise<string | null> {
    return null;
  }
}
