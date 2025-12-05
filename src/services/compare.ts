import { NormalizedMarket, SpreadResult } from '../types';
import { MARKET_MAPPINGS } from '../config/marketMappings';
import { fetchPolymarketMarkets } from './polymarket';
import { fetchKalshiMarkets } from './kalshi';
import { logger } from '../utils/logger';

let latestSpreads: SpreadResult[] = [];

export const getLatestSpreads = (): SpreadResult[] => latestSpreads;

export const updateLatestSpreads = (data: SpreadResult[]): void => {
  latestSpreads = data;
};

function findMatchingMarket(
  markets: NormalizedMarket[],
  searchTerm: string,
  source: 'polymarket' | 'kalshi'
): NormalizedMarket | null {
  // First try exact ID match
  let match = markets.find(m => m.id === searchTerm);
  
  // Then try fuzzy matching on question
  if (!match) {
    match = markets.find(m => 
      m.source === source &&
      m.question.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }
  
  return match || null;
}

export async function refreshSpreads(): Promise<SpreadResult[]> {
  try {
    logger.info('Refreshing spreads...');
    
    const [polyMarkets, kalshiMarkets] = await Promise.all([
      fetchPolymarketMarkets(),
      fetchKalshiMarkets()
    ]);
    
    logger.info(`Found ${polyMarkets.length} Polymarket markets and ${kalshiMarkets.length} Kalshi markets`);
    
    // Process hardcoded mappings first
    const mappedResults: SpreadResult[] = MARKET_MAPPINGS.map((mapping) => {
      const polyMarket = findMatchingMarket(polyMarkets, mapping.polymarketIdOrMatch, 'polymarket');
      const kalshiMarket = findMatchingMarket(kalshiMarkets, mapping.kalshiIdOrMatch, 'kalshi');
      
      const polymarketYes = polyMarket?.yesPrice ?? null;
      const kalshiYes = kalshiMarket?.yesPrice ?? null;
      
      let spread: number | null = null;
      if (polymarketYes !== null && kalshiYes !== null) {
        spread = Math.abs(polymarketYes - kalshiYes);
      }
      
      return {
        key: mapping.key,
        displayName: mapping.displayName,
        polymarketYes,
        kalshiYes,
        spread,
        lastUpdated: new Date().toISOString()
      };
    });
    
    // Auto-discover markets: find markets with similar questions
    const autoDiscovered: SpreadResult[] = [];
    const processedPairs = new Set<string>();
    
    // Try to match markets by question similarity
    for (const polyMarket of polyMarkets) {
      if (polyMarket.yesPrice === null) continue;
      
      // Find best matching Kalshi market by question similarity
      const bestMatch = kalshiMarkets
        .filter(k => k.yesPrice !== null)
        .map(k => ({
          market: k,
          similarity: calculateSimilarity(polyMarket.question.toLowerCase(), k.question.toLowerCase())
        }))
        .filter(m => m.similarity > 0.5) // At least 50% similarity
        .sort((a, b) => b.similarity - a.similarity)[0];
      
      if (bestMatch) {
        const pairKey = `${polyMarket.id}-${bestMatch.market.id}`;
        if (!processedPairs.has(pairKey)) {
          processedPairs.add(pairKey);
          const spread = Math.abs(polyMarket.yesPrice! - bestMatch.market.yesPrice!);
          
          autoDiscovered.push({
            key: `auto_${polyMarket.id}_${bestMatch.market.id}`,
            displayName: `${polyMarket.question} / ${bestMatch.market.question}`,
            polymarketYes: polyMarket.yesPrice,
            kalshiYes: bestMatch.market.yesPrice,
            spread,
            lastUpdated: new Date().toISOString()
          });
        }
      }
    }
    
    // Combine mapped and auto-discovered results
    const allResults = [...mappedResults, ...autoDiscovered];
    
    // Sort by spread (highest first), nulls last
    allResults.sort((a, b) => {
      if (a.spread === null && b.spread === null) return 0;
      if (a.spread === null) return 1;
      if (b.spread === null) return -1;
      return b.spread - a.spread;
    });
    
    updateLatestSpreads(allResults);
    logger.info(`Updated ${allResults.length} spread results (${mappedResults.length} mapped, ${autoDiscovered.length} auto-discovered)`);
    
    return allResults;
  } catch (error) {
    logger.error('Error refreshing spreads:', error);
    return latestSpreads; // Return cached results on error
  }
}

// Simple similarity function based on common words
function calculateSimilarity(str1: string, str2: string): number {
  const words1 = new Set(str1.split(/\s+/).filter(w => w.length > 3));
  const words2 = new Set(str2.split(/\s+/).filter(w => w.length > 3));
  
  if (words1.size === 0 || words2.size === 0) return 0;
  
  const intersection = [...words1].filter(w => words2.has(w)).length;
  const union = new Set([...words1, ...words2]).size;
  
  return intersection / union;
}

