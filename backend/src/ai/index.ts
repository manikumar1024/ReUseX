import { AIProvider } from './types';
import { MockAIProvider } from './mockProvider';
import { GraniteProvider } from './graniteProvider';
import { DisabledAIProvider } from './disabledProvider';
import { getConfig } from '../config/env';

let providerInstance: AIProvider | null = null;

export function getAIProvider(): AIProvider {
  if (providerInstance) return providerInstance;

  const cfg = getConfig();
  const mode = cfg.aiMode;

  switch (mode) {
    case 'granite':
    case 'watsonx':
      if (cfg.ibmApiKey && cfg.ibmProjectId) {
        providerInstance = new GraniteProvider();
      } else {
        console.warn('AI_MODE is set to granite/watsonx but IBM credentials are missing. Falling back to deterministic mode.');
        providerInstance = new DisabledAIProvider();
      }
      break;
    case 'mock':
      providerInstance = new MockAIProvider();
      break;
    case 'disabled':
    default:
      providerInstance = new DisabledAIProvider();
      break;
  }

  return providerInstance;
}

export function isSemanticEmbeddingActive(): boolean {
  const cfg = getConfig();
  return (cfg.aiMode === 'granite' || cfg.aiMode === 'watsonx') && Boolean(cfg.ibmApiKey && cfg.ibmProjectId);
}

export function resetAIProviderForTests(): void {
  providerInstance = null;
}

export { AIProvider };
