import 'dotenv/config';
import express, { Request, Response } from 'express';
import { refreshSpreads, getLatestSpreads } from './services/compare';
import { logger } from './utils/logger';

const app = express();
const PORT = process.env.PORT || 4000;

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// JSON spreads endpoint
app.get('/spreads', (req: Request, res: Response) => {
  try {
    const spreads = getLatestSpreads();
    res.json(spreads);
  } catch (error) {
    logger.error('Error serving spreads:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// HTML dashboard
app.get('/', (req: Request, res: Response) => {
  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Arbitrage Radar - Polymarket ↔ Kalshi</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      min-height: 100vh;
      padding: 20px;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
      background: white;
      border-radius: 12px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.3);
      overflow: hidden;
    }
    .header {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      padding: 30px;
      text-align: center;
    }
    .header h1 {
      font-size: 2.5em;
      margin-bottom: 10px;
    }
    .header p {
      opacity: 0.9;
      font-size: 1.1em;
    }
    .status {
      padding: 15px 30px;
      background: #f8f9fa;
      border-bottom: 1px solid #e9ecef;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .status span {
      font-weight: 600;
      color: #495057;
    }
    .refresh-indicator {
      display: inline-block;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #28a745;
      margin-right: 8px;
      animation: pulse 2s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    thead {
      background: #f8f9fa;
      position: sticky;
      top: 0;
    }
    th {
      padding: 15px;
      text-align: left;
      font-weight: 600;
      color: #495057;
      border-bottom: 2px solid #dee2e6;
    }
    td {
      padding: 15px;
      border-bottom: 1px solid #e9ecef;
    }
    tbody tr:hover {
      background: #f8f9fa;
    }
    .spread-high {
      color: #dc3545;
      font-weight: 700;
    }
    .spread-medium {
      color: #fd7e14;
      font-weight: 600;
    }
    .spread-low {
      color: #28a745;
    }
    .price {
      font-family: 'Courier New', monospace;
      font-weight: 600;
    }
    .null-value {
      color: #6c757d;
      font-style: italic;
    }
    .loading {
      text-align: center;
      padding: 40px;
      color: #6c757d;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🔍 Arbitrage Radar</h1>
      <p>Polymarket ↔ Kalshi Spread Monitor</p>
    </div>
    <div class="status">
      <span>
        <span class="refresh-indicator"></span>
        Auto-refreshing every 10 seconds
      </span>
      <span id="lastUpdate">Loading...</span>
    </div>
    <div id="tableContainer">
      <div class="loading">Loading spreads...</div>
    </div>
  </div>

  <script>
    function formatPrice(price) {
      if (price === null || price === undefined) return '<span class="null-value">N/A</span>';
      return '<span class="price">' + (price * 100).toFixed(2) + '%</span>';
    }
    
    function formatSpread(spread) {
      if (spread === null || spread === undefined) return '<span class="null-value">N/A</span>';
      const percentage = (spread * 100).toFixed(2);
      let className = 'spread-low';
      if (spread > 0.10) className = 'spread-high';
      else if (spread > 0.05) className = 'spread-medium';
      return '<span class="' + className + '">' + percentage + '%</span>';
    }
    
    function renderTable(data) {
      if (!data || data.length === 0) {
        document.getElementById('tableContainer').innerHTML = '<div class="loading">No data available</div>';
        return;
      }
      
      let html = '<table><thead><tr>';
      html += '<th>Market</th>';
      html += '<th>Polymarket YES</th>';
      html += '<th>Kalshi YES</th>';
      html += '<th>Spread</th>';
      html += '<th>Last Updated</th>';
      html += '</tr></thead><tbody>';
      
      data.forEach(item => {
        html += '<tr>';
        html += '<td><strong>' + escapeHtml(item.displayName) + '</strong></td>';
        html += '<td>' + formatPrice(item.polymarketYes) + '</td>';
        html += '<td>' + formatPrice(item.kalshiYes) + '</td>';
        html += '<td>' + formatSpread(item.spread) + '</td>';
        html += '<td>' + new Date(item.lastUpdated).toLocaleString() + '</td>';
        html += '</tr>';
      });
      
      html += '</tbody></table>';
      document.getElementById('tableContainer').innerHTML = html;
    }
    
    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }
    
    async function fetchSpreads() {
      try {
        const response = await fetch('/spreads');
        const data = await response.json();
        renderTable(data);
        document.getElementById('lastUpdate').textContent = 'Last updated: ' + new Date().toLocaleTimeString();
      } catch (error) {
        console.error('Error fetching spreads:', error);
        document.getElementById('tableContainer').innerHTML = '<div class="loading">Error loading data</div>';
      }
    }
    
    // Initial load
    fetchSpreads();
    
    // Auto-refresh every 10 seconds
    setInterval(fetchSpreads, 10000);
  </script>
</body>
</html>
  `);
});

// Startup
async function startServer() {
  try {
    // Initial refresh
    await refreshSpreads();
    
    // Set up periodic refresh every 10 seconds
    setInterval(async () => {
      try {
        await refreshSpreads();
      } catch (error) {
        logger.error('Error in periodic refresh:', error);
      }
    }, 10000);
    
    app.listen(PORT, () => {
      logger.info(`🚀 Arbitrage Radar server running on http://localhost:${PORT}`);
      logger.info(`📊 Dashboard: http://localhost:${PORT}/`);
      logger.info(`📡 API: http://localhost:${PORT}/spreads`);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();

