import fetch from 'node-fetch';
import { NormalizedMarket } from '../types';
import { logger } from '../utils/logger';

interface PolymarketOutcome {
  name: string;
  price?: number;
  outcome?: string;
  priceNum?: number;
}

interface PolymarketMarket {
  id: string;
  question: string;
  slug: string;
  outcomes?: PolymarketOutcome[];
  outcomePrices?: number[];
  active?: boolean;
  closed?: boolean;
}

interface PolymarketResponse {
  data?: PolymarketMarket[];
  markets?: PolymarketMarket[];
}

async function fetchMarketPricesFromOrderbook(conditionId: string): Promise<{ yesPrice: number | null; noPrice: number | null }> {
  try {
    // Fetch orderbook for YES outcome
    const yesOrderbookUrl = `https://clob.polymarket.com/book?token_id=${conditionId}-YES`;
    const yesResponse = await fetch(yesOrderbookUrl);
    
    if (yesResponse.ok) {
      const yesBookData = await yesResponse.json();
      let yesPrice: number | null = null;
      
      // Extract best bid/ask and calculate mid price
      if (yesBookData.bids && yesBookData.bids.length > 0 && yesBookData.asks && yesBookData.asks.length > 0) {
        const bestBid = parseFloat(yesBookData.bids[0][0]);
        const bestAsk = parseFloat(yesBookData.asks[0][0]);
        yesPrice = (bestBid + bestAsk) / 2;
      } else if (yesBookData.bids && yesBookData.bids.length > 0) {
        // Use best bid if no asks
        yesPrice = parseFloat(yesBookData.bids[0][0]);
      } else if (yesBookData.asks && yesBookData.asks.length > 0) {
        // Use best ask if no bids
        yesPrice = parseFloat(yesBookData.asks[0][0]);
      }
      
      if (yesPrice !== null) {
        const noPrice = 1 - yesPrice;
        return { yesPrice, noPrice };
      }
    }
  } catch (err) {
    // Silently fail
  }
  return { yesPrice: null, noPrice: null };
}

export async function fetchPolymarketMarkets(): Promise<NormalizedMarket[]> {
  try {
    logger.info('Fetching Polymarket markets...');
    
    // Try Gamma API first (has prices in outcomes)
    const endpoints = [
      'https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=500',
      'https://gamma-api.polymarket.com/markets?limit=500'
    ];
    
    let jsonData: any = null;
    let lastError: Error | null = null;
    let usedClobApi = false;
    
    for (const url of endpoints) {
      try {
        logger.info(`Trying Polymarket endpoint: ${url}`);
        const response = await fetch(url);
        
        if (!response.ok) {
          logger.warn(`Polymarket endpoint ${url} returned ${response.status}`);
          continue;
        }
        
        jsonData = await response.json();
        usedClobApi = url.includes('clob.polymarket.com');
        logger.info(`Polymarket API response structure: ${JSON.stringify(Object.keys(jsonData)).substring(0, 200)}`);
        
        // Log sample of first market if available
        const sample = Array.isArray(jsonData) ? jsonData[0] : (jsonData.data?.[0] || jsonData.markets?.[0] || Object.values(jsonData)[0]);
        if (sample) {
          logger.info(`Sample Polymarket market structure: ${JSON.stringify(sample).substring(0, 400)}`);
        }
        
        break;
      } catch (err) {
        lastError = err as Error;
        logger.warn(`Failed to fetch from ${url}:`, err);
        continue;
      }
    }
    
    if (!jsonData) {
      throw lastError || new Error('All Polymarket endpoints failed');
    }
    
    // Handle different response structures
    let markets: any[] = [];
    if (Array.isArray(jsonData)) {
      markets = jsonData;
    } else if (jsonData.data) {
      markets = Array.isArray(jsonData.data) ? jsonData.data : Object.values(jsonData.data);
    } else if (jsonData.markets) {
      markets = Array.isArray(jsonData.markets) ? jsonData.markets : Object.values(jsonData.markets);
    } else {
      // If it's an object with numeric keys, convert to array
      markets = Object.values(jsonData);
    }
    logger.info(`Found ${markets.length} raw Polymarket markets (CLOB API: ${usedClobApi})`);
    
    const filteredMarkets = markets.filter((market: PolymarketMarket) => {
      const marketAny = market as any;
      
      // For CLOB API, check accepting_orders instead of closed
      if (usedClobApi) {
        // CLOB API: filter by accepting_orders and active
        if (marketAny.accepting_orders === false || marketAny.active === false || marketAny.archived === true) {
          return false;
        }
        return true;
      } else {
        // Gamma API: use active and closed flags
        if (market.active === false || market.closed) {
          return false;
        }
        return true;
      }
    });
    
    const normalized: NormalizedMarket[] = await Promise.all(
      filteredMarkets.map(async (market: PolymarketMarket) => {
        let yesPrice: number | null = null;
        let noPrice: number | null = null;
        
        const marketAny = market as any;
        
        // CLOB API doesn't include prices in market list - we'll fetch from orderbook if needed
        // But first check if prices are in the response
        if (usedClobApi) {
          // CLOB API structure: check for price fields directly (usually not present)
          yesPrice = marketAny.yesPrice ?? marketAny.yes_price ?? 
                     marketAny.lastPrice ?? marketAny.price ??
                     (marketAny.outcomes?.[0]?.price ?? null);
          noPrice = marketAny.noPrice ?? marketAny.no_price ?? 
                    marketAny.no_lastPrice ?? marketAny.no_price ??
                    (marketAny.outcomes?.[1]?.price ?? null);
          
          if (yesPrice !== null) {
            if (yesPrice > 1 && yesPrice <= 100) yesPrice = yesPrice / 100;
            if (noPrice === null) noPrice = 1 - yesPrice;
          }
        }
        
        // Try outcomes array (Gamma API or CLOB API)
        if ((yesPrice === null || noPrice === null) && market.outcomes && Array.isArray(market.outcomes) && market.outcomes.length >= 2) {
          const yesOutcome = market.outcomes.find((o: PolymarketOutcome) => {
            const name = (o.name || o.outcome || '').toLowerCase();
            return name.includes('yes') || name.includes('true') || name === 'yes';
          });
          const noOutcome = market.outcomes.find((o: PolymarketOutcome) => {
            const name = (o.name || o.outcome || '').toLowerCase();
            return name.includes('no') || name.includes('false') || name === 'no';
          });
          
          // Try different price fields - check all possible locations
          if (yesOutcome) {
            yesPrice = (yesOutcome as any).priceNum ?? 
                      (yesOutcome as any).price ?? 
                      (yesOutcome as any).lastPrice ??
                      (yesOutcome as any).currentPrice ?? null;
            
            // Convert from cents/percentage if needed
            if (yesPrice !== null) {
              if (yesPrice > 1 && yesPrice <= 100) {
                yesPrice = yesPrice / 100;
              } else if (yesPrice > 100) {
                yesPrice = yesPrice / 10000; // Might be in basis points
              }
            }
          }
          
          if (noOutcome) {
            noPrice = (noOutcome as any).priceNum ?? 
                     (noOutcome as any).price ?? 
                     (noOutcome as any).lastPrice ??
                     (noOutcome as any).currentPrice ?? null;
            
            if (noPrice !== null) {
              if (noPrice > 1 && noPrice <= 100) {
                noPrice = noPrice / 100;
              } else if (noPrice > 100) {
                noPrice = noPrice / 10000;
              }
            }
          }
          
          // If we have outcomes but no prices, try first two outcomes as YES/NO
          if (yesPrice === null && market.outcomes.length >= 2) {
            const firstOutcome = market.outcomes[0] as any;
            // Gamma API stores prices in price field, often as string
            yesPrice = firstOutcome.priceNum ?? 
                      (typeof firstOutcome.price === 'string' ? parseFloat(firstOutcome.price) : firstOutcome.price) ?? 
                      firstOutcome.lastPrice ?? null;
            if (yesPrice !== null && yesPrice > 1 && yesPrice <= 100) yesPrice = yesPrice / 100;
            
            const secondOutcome = market.outcomes[1] as any;
            noPrice = secondOutcome.priceNum ?? 
                     (typeof secondOutcome.price === 'string' ? parseFloat(secondOutcome.price) : secondOutcome.price) ?? 
                     secondOutcome.lastPrice ?? null;
            if (noPrice !== null && noPrice > 1 && noPrice <= 100) noPrice = noPrice / 100;
          }
        }
        
        // Log if we still don't have prices for debugging
        if (yesPrice === null && market.question) {
          logger.warn(`No price found for Polymarket market: ${market.question.substring(0, 50)} - outcomes: ${market.outcomes?.length || 0}`);
        }
        
        // Fallback: try outcomePrices array if available
        if ((yesPrice === null || noPrice === null) && market.outcomePrices && Array.isArray(market.outcomePrices) && market.outcomePrices.length >= 2) {
          yesPrice = market.outcomePrices[0] ?? null;
          noPrice = market.outcomePrices[1] ?? null;
          // Convert from cents if needed
          if (yesPrice !== null && yesPrice > 1 && yesPrice <= 100) yesPrice = yesPrice / 100;
          if (noPrice !== null && noPrice > 1 && noPrice <= 100) noPrice = noPrice / 100;
        }
        
        // Try other common price fields on the market object
        if (yesPrice === null) {
          yesPrice = marketAny.yesPrice ?? marketAny.yes_price ?? marketAny.currentPrice ?? 
                     marketAny.lastPrice ?? marketAny.price ?? null;
          if (yesPrice !== null && yesPrice > 1 && yesPrice <= 100) yesPrice = yesPrice / 100;
        }
        
        // Skip orderbook fetching - too slow. Prices should be in Gamma API outcomes.
        
        const marketId = market.id || market.slug || marketAny.marketId || '';
        const question = market.question || marketAny.title || marketAny.name || '';
        
        return {
          id: marketId,
          source: 'polymarket' as const,
          question,
          yesPrice,
          noPrice
        };
      })
    );
    
    const finalNormalized = normalized.filter((market: NormalizedMarket) => {
        const isValid = market.id && market.question;
        if (!isValid) {
          logger.warn(`Filtered out invalid Polymarket market: ${JSON.stringify(market).substring(0, 100)}`);
        }
        return isValid;
      });
    
    logger.info(`Fetched ${normalized.length} Polymarket markets`);
    if (normalized.length > 0) {
      logger.info(`Sample Polymarket market: ${normalized[0].question} - YES: ${normalized[0].yesPrice}, NO: ${normalized[0].noPrice}`);
    }
    return normalized;
  } catch (error) {
    logger.error('Error fetching Polymarket markets:', error);
    return [];
  }
}

