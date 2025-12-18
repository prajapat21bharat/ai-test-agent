/**
 * Knowledge base retrieval system
 */

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { Citation } from './grounding.js';

export interface RetrievalOptions {
  topK?: number;
  minScore?: number;
}

/**
 * Load all knowledge base files
 */
function loadKnowledgeBase(): Map<string, string> {
  const kbPath = join(process.cwd(), 'kb');
  const files = readdirSync(kbPath).filter(f => f.endsWith('.md'));
  const kb = new Map<string, string>();

  for (const file of files) {
    const filePath = join(kbPath, file);
    const content = readFileSync(filePath, 'utf-8');
    kb.set(file, content);
  }

  return kb;
}

/**
 * Split text into chunks (lines)
 */
function chunkText(text: string, chunkSize: number = 3): string[] {
  const lines = text.split('\n').filter(line => line.trim());
  const chunks: string[] = [];

  for (let i = 0; i < lines.length; i += chunkSize) {
    const chunk = lines.slice(i, i + chunkSize).join('\n');
    if (chunk.trim()) {
      chunks.push(chunk);
    }
  }

  return chunks;
}

/**
 * Simple keyword-based scoring with synonym support
 */
function scoreRelevance(query: string, text: string): number {
  const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 0);
  const textLower = text.toLowerCase();
  let score = 0;

  // Synonym mapping for better matching
  const synonyms: Record<string, string[]> = {
    'return': ['refund', 'return', 'returns'],
    'refund': ['refund', 'return', 'returns'],
    'item': ['item', 'product', 'purchase'],
  };

  for (const word of queryWords) {
    if (word.length > 0) {
      // Check direct match
      const count = (textLower.match(new RegExp(`\\b${word}\\b`, 'g')) || []).length;
      score += count;
      
      // Check synonyms
      if (synonyms[word]) {
        for (const synonym of synonyms[word]) {
          const synonymCount = (textLower.match(new RegExp(`\\b${synonym}\\b`, 'g')) || []).length;
          score += synonymCount;
        }
      }
      
      // Boost score for important keywords
      if (['upgrade', 'downgrade', 'change', 'plan', 'return', 'refund', 'api', 'rate', 'limit', 'address', 'office', 'location', 'format', 'file', 'supported', 'processing', 'time'].includes(word)) {
        score += count * 2; // Double weight for these keywords
      }
    }
  }

  return score;
}

/**
 * Rewrite query to be more search-friendly (max 12 words)
 */
export function rewriteQuery(userText: string): string {
  // Remove common stop words and keep important terms
  // Keep important words like "upgrade", "downgrade", "change", "return" even if they're short
  const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'is', 'are', 'was', 'were', 'what', 'how', 'when', 'where', 'why', 'your', 'you', 'can', 'get', 'number', 'numbers', 'my', 'i', 'does', 'do', 'take', 'takes', 'took', 'taken', 'have', 'has', 'had', 'it', 'will']);
  const importantWords = ['upgrade', 'downgrade', 'change', 'return', 'refund', 'item', 'api', 'rate', 'limit', 'address', 'office', 'location', 'format', 'file', 'supported', 'processing', 'time'];
  
  const words = userText
    .toLowerCase()
    .split(/\s+/)
    .filter(w => (w.length > 2 && !stopWords.has(w)) || importantWords.includes(w))
    .slice(0, 12); // Max 12 words

  return words.join(' ');
}

/**
 * Retrieve relevant snippets from knowledge base
 */
export function retrieve(
  query: string,
  options: RetrievalOptions = {}
): Citation[] {
  const { topK = 5, minScore = 1 } = options; // Default minScore to 1 to require at least one match
  const kb = loadKnowledgeBase();
  const rewrittenQuery = rewriteQuery(query);
  
  // If rewritten query is empty or too short, return empty
  if (!rewrittenQuery || rewrittenQuery.split(' ').length === 0) {
    return [];
  }
  
  const candidates: Array<{ citation: Citation; score: number }> = [];

  // Search through all files
  for (const [fileName, content] of kb.entries()) {
    const chunks = chunkText(content, 3); // 1-3 lines per chunk

    for (const chunk of chunks) {
      const score = scoreRelevance(rewrittenQuery, chunk);
      if (score >= minScore) {
        candidates.push({
          citation: {
            file: `kb/${fileName}`,
            snippet: chunk.trim(),
          },
          score,
        });
      }
    }
  }

  // Sort by score and return top K
  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, topK).map(c => c.citation);
}

