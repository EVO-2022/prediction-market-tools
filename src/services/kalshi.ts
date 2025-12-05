import fetch from 'node-fetch';
import { NormalizedMarket } from '../types';
import { logger } from '../utils/logger';

interface KalshiMarket {
  ticker: string;
  event_ticker?: string;
  title: string;
  yes_price?: number;
  no_price?: number;
  yes_bid?: number;
  yes_ask?: number;
  no_bid?: number;
  no_ask?: number;
  last_price?: number;
  status?: string;
}

interface KalshiResponse {
  markets?: KalshiMarket[];
  events?: KalshiMarket[];
}

export async function fetchKalshiMarkets(): Promise<NormalizedMarket[]> {
  try {
    logger.info('Fetching Kalshi markets...');
    
    // Try multiple endpoints - limit to 500 for performance
    const endpoints = [
      'https://api.elections.kalshi.com/trade-api/v2/markets?status=open&limit=500',
      'https://trading-api.kalshi.com/trade-api/v2/markets?status=open&limit=500'
    ];
    
    let data: any = null;
    let lastError: Error | null = null;
    
    for (const url of endpoints) {
      try {
        logger.info(`Trying Kalshi endpoint: ${url}`);
        const response = await fetch(url);
        
        if (!response.ok) {
          logger.warn(`Kalshi endpoint ${url} returned ${response.status}: ${response.statusText}`);
          const errorText = await response.text().catch(() => '');
          logger.warn(`Kalshi error response: ${errorText.substring(0, 200)}`);
          continue;
        }
        
        data = await response.json();
        logger.info(`Kalshi API response structure: ${JSON.stringify(Object.keys(data)).substring(0, 200)}`);
        
        // Log sample of first market if available
        const sample = data.markets?.[0] || data.events?.[0] || (Array.isArray(data) ? data[0] : null);
        if (sample) {
          logger.info(`Sample Kalshi market structure: ${JSON.stringify(sample).substring(0, 300)}`);
        }
        
        break;
      } catch (err) {
        lastError = err as Error;
        logger.warn(`Failed to fetch from ${url}:`, err);
        continue;
      }
    }
    
    if (!data) {
      logger.warn('All Kalshi public endpoints failed, trying authenticated endpoint if credentials available...');
      
      // If public endpoint fails, try with auth if credentials are provided
      const apiBaseUrl = process.env.KALSHI_API_BASE_URL;
      const email = process.env.KALSHI_EMAIL;
      const password = process.env.KALSHI_PASSWORD;
      
      if (apiBaseUrl && email && password) {
        logger.info('Trying authenticated Kalshi endpoint...');
        
        try {
          // Authenticate
          const authResponse = await fetch(`${apiBaseUrl}/trade-api/v2/login`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email, password })
          });
          
          if (authResponse.ok) {
            const authData = await authResponse.json() as { token?: string };
            const token = authData.token;
            
            if (token) {
              const marketsResponse = await fetch(`${apiBaseUrl}/trade-api/v2/markets?status=open&limit=1000`, {
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json'
                }
              });
              
              if (marketsResponse.ok) {
                data = await marketsResponse.json();
              }
            }
          }
        } catch (authErr) {
          logger.warn('Kalshi authentication failed:', authErr);
        }
      }
      
      if (!data) {
        throw lastError || new Error('All Kalshi endpoints failed');
      }
    }
    
    const markets = data.markets || data.events || (Array.isArray(data) ? data : []);
    logger.info(`Found ${markets.length} raw Kalshi markets`);
    
    return normalizeKalshiMarkets(markets);
  } catch (error) {
    logger.error('Error fetching Kalshi markets:', error);
    return [];
  }
}

function normalizeKalshiMarkets(markets: any[]): NormalizedMarket[] {
  if (!Array.isArray(markets) || markets.length === 0) {
    logger.warn('No Kalshi markets to normalize');
    return [];
  }
  
  logger.info(`Normalizing ${markets.length} Kalshi markets, sample keys: ${Object.keys(markets[0] || {}).join(', ')}`);
  
  const normalized: NormalizedMarket[] = markets
    .filter((market: any) => {
      const ticker = market.ticker || market.event_ticker || market.market_ticker || '';
      const title = market.title || market.question || market.name || market.event_title || '';
      const status = market.status || market.market_status || '';
      
      // Must have ticker and title
      if (!ticker || !title) {
        return false;
      }
      
      // Filter closed markets - only exclude if status is explicitly 'closed' or 'settled'
      if (status && (status.toLowerCase() === 'closed' || status.toLowerCase() === 'settled')) {
        return false;
      }
      
      return true;
    })
    .map((market: any) => {
      const ticker = market.ticker || market.event_ticker || market.market_ticker || '';
      const title = market.title || market.question || market.name || market.event_title || '';
      
      let yesPrice: number | null = null;
      let noPrice: number | null = null;
      
      // Try all possible price field names
      const yesPriceRaw = market.yes_price ?? market.yesPrice ?? market.yes_bid_ask_mid ?? 
                          market.last_price ?? market.lastPrice ?? null;
      
      if (yesPriceRaw !== null && yesPriceRaw !== undefined) {
        yesPrice = Number(yesPriceRaw);
        // Kalshi prices are typically 0-100 (cents), convert to 0-1
        if (yesPrice > 1 && yesPrice <= 100) {
          yesPrice = yesPrice / 100;
        } else if (yesPrice > 100) {
          yesPrice = yesPrice / 10000; // Might be in basis points
        }
      } else if (market.yes_bid !== undefined && market.yes_ask !== undefined) {
        // Use mid price from bid/ask
        yesPrice = (Number(market.yes_bid) + Number(market.yes_ask)) / 2;
        if (yesPrice > 1 && yesPrice <= 100) {
          yesPrice = yesPrice / 100;
        }
      }
      
      const noPriceRaw = market.no_price ?? market.noPrice ?? market.no_bid_ask_mid ?? null;
      
      if (noPriceRaw !== null && noPriceRaw !== undefined) {
        noPrice = Number(noPriceRaw);
        if (noPrice > 1 && noPrice <= 100) {
          noPrice = noPrice / 100;
        } else if (noPrice > 100) {
          noPrice = noPrice / 10000;
        }
      } else if (market.no_bid !== undefined && market.no_ask !== undefined) {
        noPrice = (Number(market.no_bid) + Number(market.no_ask)) / 2;
        if (noPrice > 1 && noPrice <= 100) {
          noPrice = noPrice / 100;
        }
      } else if (yesPrice !== null) {
        // Calculate no price from yes price
        noPrice = 1 - yesPrice;
      }
      
      return {
        id: ticker,
        source: 'kalshi' as const,
        question: title,
        yesPrice,
        noPrice
      };
    });
  
  logger.info(`Fetched ${normalized.length} Kalshi markets`);
  if (normalized.length > 0) {
    const withPrices = normalized.filter(m => m.yesPrice !== null);
    logger.info(`Sample Kalshi market: ${normalized[0].question.substring(0, 60)} - YES: ${normalized[0].yesPrice}, NO: ${normalized[0].noPrice}`);
    logger.info(`${withPrices.length} of ${normalized.length} Kalshi markets have YES prices`);
  }
  return normalized;
}

