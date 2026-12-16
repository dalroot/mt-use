import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unsupportedError, validationError } from './errors.js';

const SYMBOLS = [
  { name: 'XAUUSD', description: 'Gold vs US Dollar', digits: 2, ta: 1, path: 'Metals\\XAUUSD' },
  { name: 'EURUSD', description: 'Euro vs US Dollar', digits: 5, ta: 2, path: 'Forex\\EURUSD' },
  { name: 'GBPUSD', description: 'Pound vs US Dollar', digits: 5, ta: 3, path: 'Forex\\GBPUSD' },
  { name: 'USDJPY', description: 'US Dollar vs Yen', digits: 3, ta: 4, path: 'Forex\\USDJPY' },
];
const PRICES = { XAUUSD: [4300, 4300.2], EURUSD: [1.1, 1.1001], GBPUSD: [1.27, 1.2701], USDJPY: [155, 155.01] };

function initialState() {
  return { nextTicket: 1000, positions: [], orders: [], deals: [], historyOrders: [], book: {} };
}

export class MockBackend {
  constructor({ env = process.env, home } = {}) {
    this.env = env;
    this.home = home || env.MT_USE_HOME || path.join(os.homedir(), '.mt-use');
    this.stateFile = env.MT_USE_MOCK_STATE || path.join(this.home, 'mock-state.json');
    this.state = this.load();
  }

  load() {
    try { return { ...initialState(), ...JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) }; }
    catch { return initialState(); }
  }

  save() {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true, mode: 0o700 });
    const tmp = `${this.stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.stateFile);
  }

  async initialize() { return { connected: true, logged_in: true, protocol: 'mock', server: 'Mock-Demo' }; }
  async login() { return { connected: true, logged_in: true, protocol: 'mock', account: await this.account_info() }; }
  async logout() { return { connected: false, logged_in: false }; }
  async shutdown() { return this.logout(); }
  async close() {}
  async version() { return { client: 'mt-use mock', protocol: 'mock' }; }
  async last_error() { return { code: 0, message: 'ok' }; }
  async terminal_info() { return { connected: true, logged_in: true, name: 'mt-use mock', trade_allowed: true }; }
  async account_info() {
    const profit = this.state.positions.reduce((sum, p) => sum + Number(p.profit || 0), 0);
    return {
      login: Number(this.env.MT5_LOGIN || 12345678),
      server: this.env.MT5_SERVER || 'Mock-Demo',
      company: 'Mock', currency: 'USD', balance: 6000, credit: 0,
      equity: 6000 + profit, margin: 0, margin_free: 6000 + profit,
      margin_level: 0, profit, leverage: 100, trade_mode: 0, account_type: 2,
      group: 'mock', positions_count: this.state.positions.length,
    };
  }

  async symbols_total() { return SYMBOLS.length; }
  async symbols_get(params = {}) {
    if (!params.group) return structuredClone(SYMBOLS);
    const pattern = new RegExp(`^${String(params.group).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`, 'i');
    return structuredClone(SYMBOLS.filter((s) => pattern.test(s.name)));
  }

  symbol(symbol) {
    const found = SYMBOLS.find((s) => s.name === symbol);
    if (!found) throw validationError(`Unknown symbol: ${symbol}`);
    return found;
  }

  async symbol_info(params = {}) {
    const symbol = this.symbol(params.symbol);
    const contract = symbol.name === 'XAUUSD' ? 100 : 100000;
    const tickSize = 10 ** (-symbol.digits);
    return {
      ...symbol, point: tickSize, trade_contract_size: contract, contract_size: contract,
      trade_tick_size: tickSize, trade_tick_value: contract * tickSize,
      tick_size: tickSize, tick_value: contract * tickSize,
      trade_mode: 4, volume_min: 0.01, volume_max: 100, volume_step: 0.01,
      trade_stops_level: 0, filling_mode: 3,
    };
  }

  async symbol_info_tick(params = {}) {
    const symbol = this.symbol(params.symbol);
    const [bid, ask] = PRICES[symbol.name];
    return { symbol: symbol.name, bid, ask, last: bid, time: Math.floor(Date.now() / 1000), flags: 0, spread: Math.round((ask - bid) / (10 ** -symbol.digits)) };
  }

  async symbol_select(params = {}) {
    this.symbol(params.symbol);
    return { symbol: params.symbol, selected: params.enable !== false, subscribed: params.enable !== false };
  }

  async market_book_add(params = {}) {
    this.symbol(params.symbol); this.state.book[params.symbol] = true; this.save();
    return { symbol: params.symbol, subscribed: true };
  }

  async market_book_get(params = {}) {
    this.symbol(params.symbol);
    if (!this.state.book[params.symbol]) return [];
    const [bid, ask] = PRICES[params.symbol];
    return [
      { type: 1, price: bid, volume: 1, volume_dbl: 1 },
      { type: 2, price: ask, volume: 1, volume_dbl: 1 },
    ];
  }

  async market_book_release(params = {}) {
    this.symbol(params.symbol); delete this.state.book[params.symbol]; this.save();
    return { symbol: params.symbol, subscribed: false };
  }

  candles(params = {}) {
    const symbol = this.symbol(params.symbol);
    const count = Number(params.count || 100);
    const [bid] = PRICES[symbol.name];
    const now = Math.floor(Date.now() / 1000);
    return Array.from({ length: count }, (_, i) => {
      const open = bid + i * (10 ** -symbol.digits);
      return {
        time: now - (count - i) * 900, open, high: open + 1, low: open - 1,
        close: open + 0.5, tick_volume: 100 + i, spread: 20, real_volume: 0,
      };
    });
  }

  async copy_rates_from_pos(params) { return this.candles(params); }
  async copy_rates_from(params) { return this.candles(params); }
  async copy_rates_range(params) { return this.candles(params); }

  async copy_ticks_from(params = {}) { return this.ticks(params); }
  async copy_ticks_range(params = {}) { return this.ticks(params); }
  ticks(params = {}) {
    const symbol = this.symbol(params.symbol);
    const count = Number(params.count || 100);
    const [bid, ask] = PRICES[symbol.name];
    const now = Math.floor(Date.now() / 1000);
    return Array.from({ length: count }, (_, i) => ({
      symbol: symbol.name, bid, ask, last: bid, time: now - count + i, flags: 0,
      spread: Math.round((ask - bid) / (10 ** -symbol.digits)),
    }));
  }

  filter(items, params = {}) {
    let out = items;
    if (params.ticket) out = out.filter((item) => item.ticket === Number(params.ticket));
    if (params.symbol) out = out.filter((item) => item.symbol === params.symbol);
    return structuredClone(out);
  }

  async positions_total() { return this.state.positions.length; }
  async positions_get(params = {}) { return this.filter(this.state.positions, params); }
  async orders_total() { return this.state.orders.length; }
  async orders_get(params = {}) { return this.filter(this.state.orders, params); }

  historyFilter(items, params = {}) {
    let out = items;
    if (params.ticket) out = out.filter((item) => item.ticket === Number(params.ticket) || item.order === Number(params.ticket));
    if (params.position) out = out.filter((item) => item.position_id === Number(params.position));
    return structuredClone(out);
  }

  async history_orders_get(params = {}) { return this.historyFilter(this.state.historyOrders, params); }
  async history_deals_get(params = {}) { return this.historyFilter(this.state.deals, params); }
  async history_orders_total(params = {}) { return (await this.history_orders_get(params)).length; }
  async history_deals_total(params = {}) { return (await this.history_deals_get(params)).length; }

  async order_calc_margin(params = {}) {
    const info = await this.symbol_info(params);
    return (params.volume * info.trade_contract_size * params.price) / 100;
  }

  async order_calc_profit(params = {}) {
    const info = await this.symbol_info(params);
    const direction = Number(params.action) === 0 ? 1 : -1;
    return direction * (params.price_close - params.price_open) * params.volume * info.trade_contract_size;
  }

  async order_check(params = {}) {
    const request = params.request || params;
    this.symbol(request.symbol);
    return { retcode: 0, comment: 'mock check passed', request };
  }

  async order_send(params = {}) {
    const request = params.request || params;
    this.symbol(request.symbol);
    const now = Math.floor(Date.now() / 1000);
    const action = Number(request.action);
    if (action === 1 || action === 3) {
      if (request.position) {
        const index = this.state.positions.findIndex((p) => p.ticket === Number(request.position));
        if (index < 0) return { retcode: 10038, comment: 'POSITION_NOT_FOUND' };
        const position = this.state.positions[index];
        const volume = Number(request.volume || position.volume);
        const dealTicket = this.state.nextTicket++;
        this.state.deals.push({
          ticket: dealTicket, deal: dealTicket, order: dealTicket, time: now,
          symbol: position.symbol, type: request.type, entry: 1,
          price: request.price, volume, profit: 0, position_id: position.ticket,
          comment: request.comment || '', sl: position.sl, tp: position.tp,
        });
        if (volume >= position.volume) this.state.positions.splice(index, 1);
        else position.volume -= volume;
        this.save();
        return { retcode: 10009, deal: dealTicket, order: dealTicket, volume, price: request.price, comment: 'DONE' };
      }
      const ticket = this.state.nextTicket++;
      const position = {
        ticket, time: now, time_update: now, symbol: request.symbol,
        type: request.type, type_name: request.type === 0 ? 'BUY' : 'SELL',
        volume: request.volume, price_open: request.price, price_current: request.price,
        sl: request.sl || 0, tp: request.tp || 0, profit: 0,
        comment: request.comment || '', contract_size: request.symbol === 'XAUUSD' ? 100 : 100000,
        digits: this.symbol(request.symbol).digits, margin: 0,
      };
      this.state.positions.push(position);
      this.state.deals.push({
        ticket, deal: ticket, order: ticket, time: now, symbol: request.symbol,
        type: request.type, entry: 0, price: request.price, volume: request.volume,
        profit: 0, position_id: ticket, comment: request.comment || '',
        sl: request.sl || 0, tp: request.tp || 0,
      });
      this.save();
      return { retcode: 10009, deal: ticket, order: ticket, volume: request.volume, price: request.price, comment: 'DONE' };
    }
    if (action === 5) {
      const ticket = this.state.nextTicket++;
      const order = {
        ticket, order: ticket, symbol: request.symbol, time_setup: now, time_done: 0,
        type: request.type, type_filling: request.type_filling, price_open: request.price,
        price: request.price, price_current: request.price, sl: request.sl || 0, tp: request.tp || 0,
        volume_initial: request.volume, volume: request.volume, volume_current: request.volume,
        state: 1, position_id: 0, comment: request.comment || '',
        price_stoplimit: request.stoplimit || 0, type_time: request.type_time || 0,
        time_expiration: request.expiration || 0,
      };
      this.state.orders.push(order);
      this.save();
      return { retcode: 10008, order: ticket, deal: 0, volume: request.volume, price: request.price, comment: 'PLACED' };
    }
    if (action === 6) {
      const position = this.state.positions.find((p) => p.ticket === Number(request.position));
      if (!position) return { retcode: 10038, comment: 'POSITION_NOT_FOUND' };
      position.sl = request.sl || 0; position.tp = request.tp || 0; this.save();
      return { retcode: 10009, order: position.ticket, deal: 0, comment: 'DONE' };
    }
    if (action === 7) {
      const order = this.state.orders.find((o) => o.ticket === Number(request.order));
      if (!order) return { retcode: 10036, comment: 'INVALID_ORDER' };
      order.price_open = request.price; order.price = request.price;
      order.sl = request.sl || 0; order.tp = request.tp || 0;
      order.price_stoplimit = request.stoplimit || 0; this.save();
      return { retcode: 10009, order: order.ticket, deal: 0, comment: 'DONE' };
    }
    if (action === 8) {
      const index = this.state.orders.findIndex((o) => o.ticket === Number(request.order));
      if (index < 0) return { retcode: 10036, comment: 'INVALID_ORDER' };
      const [order] = this.state.orders.splice(index, 1);
      this.state.historyOrders.push({ ...order, state: 2, time_done: now });
      this.save();
      return { retcode: 10009, order: order.ticket, deal: 0, comment: 'DONE' };
    }
    if (action === 10) {
      const first = this.state.positions.findIndex((p) => p.ticket === Number(request.position));
      const second = this.state.positions.findIndex((p) => p.ticket === Number(request.position_by));
      if (first < 0 || second < 0) return { retcode: 10038, comment: 'POSITION_NOT_FOUND' };
      this.state.positions = this.state.positions.filter((_, i) => i !== first && i !== second);
      this.save();
      return { retcode: 10009, order: Number(request.position), deal: 0, comment: 'DONE' };
    }
    throw unsupportedError(`mock trade action ${action}`);
  }
}
