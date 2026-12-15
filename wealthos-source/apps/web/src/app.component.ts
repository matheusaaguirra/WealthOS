import { TranslatePipe } from './i18n/translate.pipe';
import { LanguagePickerComponent } from './language-picker.component';
import { formatLocale, overviewPath, translate } from './i18n/language';
import { Component, HostListener, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TradingChartComponent } from './trading-chart.component';
import { IconComponent } from './icon.component';
import { PwaInstallComponent } from './pwa-install.component';
import { SelectFieldComponent, SelectOption } from './select-field.component';
import { CategoryPickerComponent, FIXED_EXPENSE_CATEGORY, GOAL_CATEGORY } from './category-picker.component';
import { AccountPickerComponent } from './account-picker.component';
import { NumericInputDirective } from './numeric-input.directive';
import { StatementImportComponent, ImportedStatementRow } from './statement-import.component';
import { statementFingerprint } from './statement-parser';
import { downloadTransactionsPdf, downloadFinancialReportPdf } from './transactions-pdf';
import { StockAutocompleteComponent } from './stock-autocomplete.component';
import { createAccountFromDraft, defaultAccountId, isWalletAccount, type AccountBalanceGroup } from './account-setup';
import {siteAuth,marketApi,SiteUser,AuthConfig,StockResponse,CryptoResponse} from './services/site-api';
import { balance, summarize, parseMoneyToCents, validateAmount, validateDate, assertNoDuplicate, Entry, stockPosition, sectorPerformance, StockQuote, Holding, FIXED_INCOME_TYPES, FixedIncomeInvestment, FixedIncomeDraft, fixedIncomeFromDraft, summarizeFixedIncome, RecurringExpense, RecurringFrequency, dueRecurringExpenses, recurringDate, recurringToday, dueRecurringThroughDate, recurringAppliesInMonth, nextRecurringMonth } from '@wealthos/finance';
interface Account { id:string; name:string; institution:string; color:string; openingBalanceCents:number; balanceGroup?:AccountBalanceGroup; balanceCents?:number; }
interface Transaction extends Entry { description:string; category:string; idempotencyKey:string; recurringRuleId?:string; recurringMonth?:string; goalId?:string; }
interface Budget { id:string; category:string; limitCents:number; }
interface Goal { id:string; name:string; targetCents:number; savedCents:number; icon:string; }
interface State { accounts:Account[]; transactions:Transaction[]; budgets:Budget[]; goals:Goal[]; investments?:FixedIncomeInvestment[]; recurringExpenses?:RecurringExpense[]; }
type View = 'dashboard'|'transactions'|'recurring'|'accounts'|'goals'|'stocks'|'profile';
@Component({selector:'app-root',standalone:true,imports:[TranslatePipe,LanguagePickerComponent,CommonModule,FormsModule,SelectFieldComponent,TradingChartComponent,IconComponent,CategoryPickerComponent,AccountPickerComponent,StockAutocompleteComponent,NumericInputDirective,StatementImportComponent,PwaInstallComponent],templateUrl:'./app.component.html'})
export class AppComponent {
  readonly overviewPath=overviewPath();
  theme:'light'|'dark'=document.documentElement.dataset['theme']==='dark'?'dark':'light';
  stockTab:'market'|'portfolio'|'fixedIncome'|'detail'|'indices'|'crypto'='portfolio';
  stockPeriod:'day'|'month'|'year'='day';
  stockSearch=''; stockSector='ALL';
  readonly transactionTypeOptions:SelectOption[]=[{value:'ALL',label:translate('Todos os tipos'),icon:'transactions'},{value:'INCOME',label:translate('Receitas'),icon:'income'},{value:'EXPENSE',label:translate('Despesas'),icon:'expense'}];
  get transactionAccountOptions():SelectOption[]{return [
    {value:'ALL',label:translate('Todas as contas'),icon:'accounts',group:translate('Visão do saldo')},
    {value:'WALLET',label:translate('Carteira principal'),description:translate('Contas do dia a dia'),icon:'wallet',group:translate('Visão do saldo')},
    {value:'SEPARATE',label:translate('Saldos separados'),description:translate('Benefícios, reserva e investimentos'),icon:'accounts',group:translate('Visão do saldo')},
    ...this.state.accounts.map(a=>({value:a.id,label:a.name,localize:false,description:a.institution+' · '+(a.balanceGroup==='SEPARATE'?translate('Saldo separado'):translate('Carteira principal')),icon:'accounts',group:translate('Suas contas')}))
  ];}
  get sectorOptions():SelectOption[]{return [{value:'ALL',label:translate('Todos os setores')},...this.sectors.map(sector=>({value:sector,label:sector}))];}
  readonly chartRangeOptions:SelectOption[]=[{value:'1d',label:translate('Dia')},{value:'5d',label:translate('5 pregões')},{value:'1mo',label:translate('1 mês')}];
  readonly cryptoOptions:SelectOption[]=[{value:'BTC',label:'BTC',description:translate('Bitcoin')},{value:'ETH',label:'ETH',description:translate('Ethereum')},{value:'SOL',label:'SOL',description:translate('Solana')},{value:'XRP',label:'XRP'},{value:'ADA',label:'ADA',description:translate('Cardano')},{value:'DOGE',label:'DOGE',description:translate('Dogecoin')},{value:'BNB',label:'BNB'},{value:'USDT',label:'USDT',description:translate('Tether')}];
  readonly investmentIndexerOptions:SelectOption[]=[{value:'',label:translate('Não informado')},{value:'CDI',label:'CDI'},{value:'SELIC',label:translate('Selic')},{value:'IPCA',label:'IPCA +'},{value:'PREFIXADO',label:translate('Prefixado')}];

  quotes:StockQuote[]=[];
  holdings:Holding[]=[];
  holdingDraft={id:'',ticker:'',quantity:'',averagePrice:'',unknownCost:true};
  pendingDelete:Holding|null=null;
  readonly fixedIncomeTypes=FIXED_INCOME_TYPES;
  investmentDraft:FixedIncomeDraft=this.emptyInvestmentDraft();
  pendingDeleteInvestment:FixedIncomeInvestment|null=null;
  get fixedIncomeInvestments(){return this.state.investments??[];}
  get fixedIncomeSummary(){return summarizeFixedIncome(this.fixedIncomeInvestments);}
  private emptyInvestmentDraft():FixedIncomeDraft{return{id:'',type:'TESOURO',name:'',institution:'',invested:'',currentValue:'',investedOn:this.localToday(),maturityOn:'',indexer:'',rate:'',valueUpdatedOn:this.localToday()};}
  investmentTypeLabel(type:string){return this.fixedIncomeTypes.find(item=>item.value===type)?.label??type;}
  investmentRateLabel(row:FixedIncomeInvestment){
    if(!row.indexer)return translate('Não informado');
    if(row.rateBasisPoints===null)return row.indexer;
    const rate=new Intl.NumberFormat(formatLocale(),{maximumFractionDigits:2}).format(row.rateBasisPoints/100);
    return row.indexer==='CDI'||row.indexer==='SELIC'?rate+translate('% do {0}',[row.indexer]):row.indexer==='IPCA'?'IPCA + '+rate+translate('% a.a.'):rate+translate('% a.a. prefixado');
  }
  openFixedIncome(row?:FixedIncomeInvestment){
    if(this.busy||!this.user||!this.dataReady)return;
    this.openModal('fixedIncome');
    const money=(value:number|null)=>value===null?'':(value/100).toFixed(2).replace('.',',');
    this.investmentDraft=row?{id:row.id,type:row.type,name:row.name,institution:row.institution,invested:money(row.investedCents),currentValue:money(row.currentValueCents),investedOn:row.investedOn,maturityOn:row.maturityOn??'',indexer:row.indexer??'',rate:money(row.rateBasisPoints),valueUpdatedOn:row.valueUpdatedOn??this.localToday()}:this.emptyInvestmentDraft();
  }
  askDeleteInvestment(row:FixedIncomeInvestment){if(this.busy||!this.user||!this.dataReady)return;this.openModal('deleteFixedIncome');this.pendingDeleteInvestment=row;}

  readonly stockPeriods:{key:'day'|'month'|'year';label:string}[]=[{key:'day',label:translate('Dia')}];
  get sectors(){return [...new Set(this.sampleQuotes.map(q=>q.sector))].sort();}
  get periodLabel(){return this.stockPeriods.find(p=>p.key===this.stockPeriod)!.label;}
  get marketQuotes(){const term=this.stockSearch.trim().toLocaleLowerCase('pt-BR');return this.sampleQuotes.filter(q=>(this.stockSector==='ALL'||q.sector===this.stockSector)&&(!term||(q.ticker+' '+q.name).toLocaleLowerCase('pt-BR').includes(term))).sort((a,b)=>(b.changes[this.stockPeriod]??-Infinity)-(a.changes[this.stockPeriod]??-Infinity));}
  get marketLeaders(){return this.marketQuotes.filter(q=>q.priceCents!==null&&(q.changes[this.stockPeriod]??0)>0).slice(0,4);}
  get sectorRows(){return sectorPerformance(this.sampleQuotes.filter(q=>q.priceCents!==null),this.stockPeriod);}
  get positions(){return this.holdings.map(holding=>{const quote=this.quotes.find(q=>q.ticker===holding.ticker);const change=quote?.changes.day;return {holding,quote,dayChangePercent:typeof change==='number'&&Number.isFinite(change)&&change>=-100?change:null,...stockPosition(holding,quote)};});}
  get portfolioMarketValue(){const valued=this.positions.filter(p=>p.marketValueCents!==null);return valued.length?this.safeTotal(valued.map(p=>p.marketValueCents!)):null;}
  get portfolioMissingQuotes(){return this.positions.filter(p=>p.marketValueCents===null).length;}
  get portfolioProfit(){const positions=this.positions;return positions.length&&positions.every(p=>p.profitCents!==null)?this.safeTotal(positions.map(p=>p.profitCents!)):null;}
  get portfolioCost(){const positions=this.positions;return positions.length&&positions.every(p=>p.costBasisCents!==null)?this.safeTotal(positions.map(p=>p.costBasisCents!)):null;}
  private safeTotal(values:number[]):number|null{let total=0;for(const value of values){total+=value;if(!Number.isSafeInteger(total))return null;}return total;}
  quoteChange(q:StockQuote){return q.changes[this.stockPeriod];}
  signedPercent(value:number|null){return value===null?translate('Indisponível'):(value>0?'+':'')+new Intl.NumberFormat(formatLocale(),{minimumFractionDigits:2,maximumFractionDigits:2}).format(value)+'%';}
  optionalMoney(value:number|null){return value===null?translate('Indisponível'):this.money(value);}
  toggleTheme(){this.theme=this.theme==='dark'?'light':'dark';document.documentElement.dataset['theme']=this.theme;document.documentElement.style.colorScheme=this.theme;document.querySelector('meta[name="theme-color"]')?.setAttribute('content',this.theme==='dark'?'#0d1823':'#f5f7f8');try{localStorage.setItem('wealthos:theme',this.theme);}catch{}}
  openHolding(holding?:Holding){if(!this.portfolioReady){this.notify(translate('Carregue sua carteira antes de editar.'));this.navigate('profile');return;}this.openModal('holding');this.holdingDraft=holding?{id:holding.id,ticker:holding.ticker,quantity:String(holding.quantity),averagePrice:holding.averagePriceCents===null?'':(holding.averagePriceCents/100).toFixed(2).replace('.',','),unknownCost:holding.averagePriceCents===null}:{id:'',ticker:'',quantity:'',averagePrice:'',unknownCost:true};}
  askDeleteHolding(holding:Holding){this.openModal('deleteHolding');this.pendingDelete=holding;}
  exportPortfolio(){const blob=new Blob([JSON.stringify({schemaVersion:1,quotes:'brapi-when-available',holdings:this.holdings},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='wealthos-minha-carteira.json';a.click();URL.revokeObjectURL(url);this.notify(translate('Carteira exportada.'));}

  user:SiteUser|null=null;portfolioReady=false;dataReady=false;revision=0;authNotice='';showPassword=false;
  authConfig:AuthConfig|null=null;
  authLoading=true;authBusy=false;authError='';userEmail='';userPassword='';userName='';userRegister=false;
  marketLoading=false;marketLoaded=false;marketError='';marketAsOf:string|null=null;
  marketResponses:Record<string,StockResponse>={};sampleResponses:Record<string,StockResponse>={};sampleQuotes:StockQuote[]=[];
  financeQuestion='';financeQuestionError='';
  selectedTicker='PETR4';chartRange='1mo';chartLoading=false;chartError='';stockDetail:StockResponse|null=null;
  cryptoLoading=false;cryptoLoaded=false;cryptoError='';cryptoData:CryptoResponse|null=null;
  selectedIndex='BMFBOVESPA:IBOV';selectedCrypto='BTC';
  readonly sandboxTickers=['PETR4','VALE3','ITUB4','MGLU3'];
  readonly indexOptions=[{symbol:'BMFBOVESPA:IBOV',name:translate('Ibovespa'),currency:translate('BRL · pontos')},{symbol:'FRED:SP500',name:'S&P 500',currency:translate('FRED · série diária · pontos')}];
  readonly cryptoSymbols:Record<string,string>={BTC:'COINBASE:BTCUSD',ETH:'COINBASE:ETHUSD',SOL:'BINANCE:SOLUSDT',XRP:'BINANCE:XRPUSDT',ADA:'BINANCE:ADAUSDT',DOGE:'BINANCE:DOGEUSDT',BNB:'BINANCE:BNBUSDT',USDT:'KRAKEN:USDTUSD'};
  constructor(private zone:NgZone){void this.initializeAuth();}
  get availableQuotes(){return this.sampleQuotes.filter(q=>q.priceCents!==null);}
  get quoteTimestamp(){const dates=Object.values(this.sampleResponses).map(q=>q.asOf).filter((d):d is string=>!!d).sort();return dates[0]||null;}
  get chartPoints(){const rows=this.stockDetail?.history.filter(p=>Number.isFinite(p.close)&&p.close>0&&Number.isFinite(Date.parse(p.date)))||[];if(!rows.length)return [];return [...rows].sort((a,b)=>a.date.localeCompare(b.date));}
  get chartPath(){const rows=this.chartPoints;if(rows.length<2)return '';const min=Math.min(...rows.map(p=>p.close)),max=Math.max(...rows.map(p=>p.close));const span=max-min||1;return rows.map((p,i)=>(i?'L':'M')+(20+i/(rows.length-1)*760).toFixed(2)+' '+(220-(p.close-min)/span*180).toFixed(2)).join(' ');}
  get chartMin(){return this.chartPoints.length?Math.min(...this.chartPoints.map(p=>p.close)):null;}
  get chartMax(){return this.chartPoints.length?Math.max(...this.chartPoints.map(p=>p.close)):null;}
  get cryptoSymbol(){return this.cryptoSymbols[this.selectedCrypto]||'COINBASE:BTCUSD';}
  get cryptoChartCurrency(){return this.cryptoSymbol.includes('USDT')?'USDT':translate('USD');}
  get stockExternalSymbol(){return this.sandboxTickers.includes(this.selectedTicker)?'BMFBOVESPA:'+this.selectedTicker:null;}
  timestamp(value:string|null|undefined){if(!value)return translate('Horário indisponível');const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat(formatLocale(),{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(d):translate('Horário indisponível');}
  usdBrl(value:number|null){return value===null?translate('Indisponível'):this.money(Math.round(value*100));}
  usd(value:number|null){return value===null?translate('Indisponível'):this.hideValues?'••••••':new Intl.NumberFormat(formatLocale(),{style:'currency',currency:translate('USD'),maximumFractionDigits:value<1?6:2}).format(value);}
  historyDate(value:string){const date=new Date(/^\d{4}-\d{2}-\d{2}$/.test(value)?value+'T12:00:00Z':value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(formatLocale(),{dateStyle:'short',timeZone:'UTC'}).format(date):translate('Data indisponível');}
  async initializeAuth(){
    this.authLoading=true;this.authError='';
    const authError=new URLSearchParams(window.location.search).get('auth_error');
    if(authError)this.authError=authError==='google'?translate('Não foi possível entrar com Google. Tente novamente ou use e-mail e senha.'):translate('Não foi possível confirmar o acesso. Tente entrar novamente.');
    try{const [config,session]=await Promise.all([siteAuth.config(),siteAuth.me()]);this.authConfig=config;if(!config.supabaseConfigured)this.authError=translate('O acesso está temporariamente indisponível. Tente novamente mais tarde.');if(session.user)await this.applyUser(session.user);else history.replaceState(null,'','/login');}
    catch(e){this.authError=e instanceof Error?e.message:translate('Não foi possível verificar a sessão.');}
    finally{this.authLoading=false;}
  }
  async applyUser(user:SiteUser){
    this.modal=null;this.accountOnboarding=false;this.resumeTransactionAfterSetup=false;this.user=user;this.state={accounts:[],transactions:[],budgets:[],goals:[]};this.holdings=[];this.dataReady=false;this.portfolioReady=false;
    const [finance,portfolio]=await Promise.all([this.loadFinancialState(),siteAuth.portfolio()]);
    this.validateHoldings(portfolio.holdings);this.state=finance.state;this.revision=finance.revision;this.holdings=portfolio.holdings;this.recurringSyncError=finance.syncError;this.dataReady=true;this.portfolioReady=true;this.authError='';
    history.replaceState(null,'','/dashboard');this.view='dashboard';void this.loadPortfolioQuotes();
    if(!this.state.accounts.length)this.openModal('account');
  }
  private async loadFinancialState(){
    try{return {...await siteAuth.syncRecurring<State>(),syncError:''};}
    catch(error){const saved=await siteAuth.finance<State>();return {...saved,syncError:error instanceof Error?error.message:translate('Não foi possível atualizar os gastos fixos. Tente novamente.')};}
  }
  private validateHoldings(holdings:Holding[]){if(!Array.isArray(holdings))throw new Error(translate('Resposta da carteira inválida.'));const tickers=new Set<string>();for(const h of holdings){stockPosition(h);if(tickers.has(h.ticker))throw new Error(translate('Ticker duplicado na carteira.'));tickers.add(h.ticker);}}
  async submitUser(){
    if(this.authBusy)return;this.authBusy=true;this.authError='';this.authNotice='';
    try{const email=this.userEmail.trim();if(!email||!this.userPassword)throw new Error(translate('Informe e-mail e senha.'));
      const data=this.userRegister?await siteAuth.register(this.userName.trim(),email,this.userPassword):await siteAuth.login(email,this.userPassword);
      if(!data.user){this.authNotice='message' in data&&data.message?data.message:translate('Confira seu e-mail para confirmar a conta e entrar.');this.userRegister=false;return;}
      await this.applyUser(data.user);this.notify(translate('Bem-vindo! Seus dados foram carregados.'));
    }catch(e){this.authError=e instanceof Error?e.message:translate('Não foi possível entrar.');}
    finally{this.userPassword='';this.authBusy=false;}
  }
  async reloadUserPortfolio(){if(!this.user||this.authBusy)return;this.authBusy=true;this.authError='';try{await this.applyUser(this.user);}catch(e){this.authError=e instanceof Error?e.message:translate('Não foi possível carregar seus dados.');}finally{this.authBusy=false;}}
  async logoutUser(){if(this.authBusy)return;this.authBusy=true;this.authError='';try{await siteAuth.logout();this.user=null;this.holdings=[];this.state={accounts:[],transactions:[],budgets:[],goals:[]};this.dataReady=false;this.portfolioReady=false;this.userPassword='';this.view='dashboard';this.modal=null;this.accountOnboarding=false;this.resumeTransactionAfterSetup=false;this.quotes=[];this.revision=0;history.replaceState(null,'','/login');}catch(e){this.authError=e instanceof Error?e.message:translate('Não foi possível sair.');}finally{this.authBusy=false;}}
  beginGoogle(){if(this.authBusy)return;this.authBusy=true;window.location.assign('/auth/google');}
  private async commitHoldings(next:Holding[]){if(!this.user||!this.portfolioReady)throw new Error(translate('Entre na sua conta e carregue a carteira antes de editar.'));this.validateHoldings(next);const saved=await siteAuth.savePortfolio(next);this.validateHoldings(saved.holdings);this.holdings=saved.holdings;}
  async refreshMarket(){if(this.marketLoading)return;this.marketLoading=true;this.marketError='';let fails=0;for(const ticker of this.sandboxTickers){try{await this.fetchQuote(ticker,'1mo','brapi');}catch(e){fails++;this.marketError=e instanceof Error?e.message:translate('Cotações indisponíveis.');}}this.marketLoaded=true;this.marketLoading=false;if(fails===0)this.marketError='';}
  private async fetchQuote(ticker:string,range='1mo',provider:'google'|'brapi'='google'){
    const response=provider==='google'?await marketApi.googleFinance(ticker,range):await marketApi.stock(ticker,range);
    const quote:StockQuote={ticker:response.ticker,name:response.name||ticker,sector:({PETR4:'Petróleo e gás',VALE3:'Mineração',ITUB4:'Bancos',MGLU3:'Varejo',WEGE3:'Indústria',BBAS3:'Bancos'} as Record<string,string>)[ticker]||'Não classificado',priceCents:response.priceCents,changes:{day:response.changePercent,month:null,year:null}};
    if(provider==='brapi'){this.sampleResponses={...this.sampleResponses,[ticker]:response};this.sampleQuotes=[...this.sampleQuotes.filter(q=>q.ticker!==ticker),quote];}else{this.marketResponses={...this.marketResponses,[ticker]:response};this.quotes=[...this.quotes.filter(q=>q.ticker!==ticker),quote];}
    return response;
  }
  async loadPortfolioQuotes(){for(const h of this.holdings){if(this.marketResponses[h.ticker]?.source==='google-finance')continue;try{await this.fetchQuote(h.ticker);}catch{}}}
  async showStockChart(ticker:string){this.stockTab='detail';this.selectedTicker=ticker;await this.loadStockChart();}
  async loadStockChart(){if(this.chartLoading)return;this.selectedTicker=this.selectedTicker.trim().toUpperCase();this.stockDetail=null;if(!/^[A-Z0-9]{4}\d{1,2}F?$/.test(this.selectedTicker)){this.chartError=translate('Informe um ticker válido, como WEGE3 ou BBAS3.');return;}this.chartLoading=true;this.chartError='';try{this.stockDetail=await this.fetchQuote(this.selectedTicker,this.chartRange);this.chartError=this.stockDetail.error||'';}catch(e){this.chartError=e instanceof Error?e.message:translate('Não foi possível consultar o Google Finance.');}finally{this.chartLoading=false;}}
  async askFinance(){if(this.chartLoading)return;this.financeQuestionError='';const question=this.financeQuestion.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();const tickers=[...new Set(question.match(/\b[A-Z0-9]{4}\d{1,2}F?\b/g)||[])];if(tickers.length>1){this.financeQuestionError=translate('Consulte uma ação por vez. Exemplo: Como está WEGE3?');return;}let ticker=tickers[0];if(!ticker){const aliases=[{name:/\bPETROBRAS\b/,ticker:'PETR4'},{name:/\bVALE\b/,ticker:'VALE3'},{name:/\bWEG\b/,ticker:'WEGE3'},{name:/\bITAU\b/,ticker:'ITUB4'},{name:/\bBANCO DO BRASIL\b/,ticker:'BBAS3'}].filter(alias=>alias.name.test(question));if(aliases.length===1)ticker=aliases[0].ticker;}if(!ticker){this.financeQuestionError=translate('Inclua o ticker na pergunta, como WEGE3, BBAS3 ou PETR4.');return;}this.selectedTicker=ticker;this.stockTab='detail';this.chartRange='1mo';await this.loadStockChart();}
  get googleFinanceUrl(){const ticker=this.stockDetail?.ticker||this.selectedTicker;return 'https://www.google.com/finance/quote/'+encodeURIComponent(/^[A-Z0-9]{4}\d{1,2}F?$/.test(ticker)?ticker:'PETR4')+':BVMF?hl=pt-BR';}
  metricFigure(value:number|string|null|undefined,currency=false){if(value===null||value===undefined||value==='')return translate('Indisponível');if(this.hideValues)return '••••••';if(typeof value==='string')return value;return new Intl.NumberFormat(formatLocale(),{notation:'compact',maximumFractionDigits:2,...(currency?{style:'currency',currency:'BRL'}:{})}).format(value);}
  async refreshCrypto(){if(this.cryptoLoading)return;this.cryptoLoading=true;this.cryptoError='';try{this.cryptoData=await marketApi.crypto();this.cryptoError=this.cryptoData.error||'';}catch(e){this.cryptoError=e instanceof Error?e.message:translate('Cotações de cripto indisponíveis.');this.cryptoData=null;}finally{this.cryptoLoaded=true;this.cryptoLoading=false;}}
  selectStockTab(tab:'market'|'portfolio'|'fixedIncome'|'detail'|'indices'|'crypto'){this.stockTab=tab;if(tab==='market'&&!this.marketLoaded)void this.refreshMarket();if(tab==='portfolio')void this.loadPortfolioQuotes();if(tab==='detail'&&!this.stockDetail)void this.loadStockChart();if(tab==='crypto'&&!this.cryptoLoaded)void this.refreshCrypto();}

  view:View = 'dashboard';
  navigation:{key:View;label:string;icon:string}[]=[{key:'dashboard',label:translate('Visão geral'),icon:'dashboard'},{key:'transactions',label:translate('Lançamentos'),icon:'transactions'},{key:'recurring',label:translate('Gastos fixos'),icon:'recurring'},{key:'accounts',label:translate('Minhas contas'),icon:'accounts'},{key:'goals',label:translate('Metas e sonhos'),icon:'goals'},{key:'stocks',label:translate('Investimentos'),icon:'stocks'},{key:'profile',label:translate('Minha conta'),icon:'profile'}];
  categories=['Alimentação','Moradia','Transporte','Compras','Saúde','Lazer','Educação','Salário','Freelance','Outros'];
  private _month = this.localToday().slice(0,7);
  get month(){return this._month;}
  set month(value:string){if(/^\d{4}-(0[1-9]|1[0-2])$/.test(value)&&value>='2000-01'&&value<='2100-12')this._month=value;}
  search=''; filterType='ALL'; filterAccount='ALL'; hideValues=false; mobileMenu=false;
  activeGraphMonth:string|null=null;
  state:State={accounts:[],transactions:[],budgets:[],goals:[]};
  modal:'transaction'|'account'|'deleteAccount'|'goal'|'progress'|'connection'|'holding'|'deleteHolding'|'stockAbout'|'fixedIncome'|'deleteFixedIncome'|'recurring'|null=null;
  error=''; toast=''; busy=false;
  accountOnboarding=false;
  editingAccountId='';
  editingTransactionId='';
  pendingDeleteAccount:Account|null=null;
  accountDeleteConfirmed=false;
  private resumeTransactionAfterSetup=false;

  draft={description:'',amount:'',type:'EXPENSE',category:'Alimentação',accountId:'',date:this.localToday(),name:'',institution:'',color:'#8052cb',opening:'0',target:'',saved:'0',goalId:'',balanceGroup:'WALLET' as AccountBalanceGroup,fixedCategory:'Moradia',fixedFrequency:'MONTHLY' as RecurringFrequency};
  recurringDraft={id:'',description:'',amount:'',accountId:'',category:'Moradia',day:1,startMonth:this.month,endMonth:'',active:true,frequency:'MONTHLY' as RecurringFrequency};
  get recurringRules(){return this.state.recurringExpenses??[];}
  get dueRecurring(){return dueRecurringExpenses(this.recurringRules,this.state.transactions,this.month);}
  get readyRecurring(){return dueRecurringThroughDate(this.recurringRules,this.state.transactions,this.month,this.recurringToday());}
  get scheduledRecurring(){return this.recurringRules.filter(rule=>rule.active&&recurringAppliesInMonth(rule,this.month));}
  get recurringMonthlyTotal(){return this.scheduledRecurring.reduce((sum,rule)=>sum+rule.amountCents,0);}
  get recurringPendingTotal(){return this.dueRecurring.reduce((sum,rule)=>sum+rule.amountCents,0);}
  recurringPosted(rule:RecurringExpense){return this.state.transactions.some(t=>t.recurringRuleId===rule.id&&t.recurringMonth===this.month);}
  recurringStatus(rule:RecurringExpense){if(!rule.active)return translate('Pausado');if(this.recurringPosted(rule))return translate('Lançado neste mês');if(this.month<rule.startMonth)return translate('Começa em ')+rule.startMonth;if(rule.endMonth&&this.month>rule.endMonth)return translate('Encerrado');if(!recurringAppliesInMonth(rule,this.month)){const next=nextRecurringMonth(rule,this.month);return next?translate('Próximo vencimento em {0}',[this.monthName(next)]):translate('Encerrado');}return recurringDate(rule,this.month)>this.recurringToday()?translate('Agendado para {0}',[this.dateLabel(recurringDate(rule,this.month))]):translate('Pendente neste mês');}
  openRecurring(rule?:RecurringExpense){this.openModal('recurring');this.recurringDraft=rule?{...rule,amount:(rule.amountCents/100).toFixed(2).replace('.',','),endMonth:rule.endMonth??'',frequency:rule.frequency??'MONTHLY'}:{id:'',description:'',amount:'',accountId:defaultAccountId(this.state.accounts),category:'Moradia',day:1,startMonth:this.month,endMonth:'',active:true,frequency:'MONTHLY'};}
  recurringAmountSuffix(rule:RecurringExpense){return rule.frequency==='ANNUAL'?translate('/ ano'):translate('/ mês');}
  recurringScheduleLabel(rule:RecurringExpense){if(rule.frequency!=='ANNUAL')return translate('Todo dia {0}',[rule.day]);const lastDay=new Date(Date.UTC(2024,Number(rule.startMonth.slice(5)),0)).getUTCDate();const label=new Intl.DateTimeFormat(formatLocale(),{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2024,Number(rule.startMonth.slice(5))-1,Math.min(rule.day,lastDay))));return translate('Todo ano em {0}',[label]);}
  private monthName(month:string){return new Intl.DateTimeFormat(formatLocale(),{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-15T12:00:00Z'));}
  async generateRecurring(){if(this.busy||!this.dataReady||!this.user)return;const due=this.readyRecurring;if(!due.length)return;const previous=this.state;this.busy=true;try{const generated:Transaction[]=due.map(rule=>({id:this.uuid(),idempotencyKey:this.uuid(),accountId:rule.accountId,description:rule.description,category:rule.category,amountCents:rule.amountCents,date:recurringDate(rule,this.month),type:'EXPENSE',recurringRuleId:rule.id,recurringMonth:this.month}));this.state={...this.state,transactions:[...this.state.transactions,...generated]};await this.persist();this.notify(generated.length+translate(' despesa(s) fixa(s) lançada(s) neste mês.'));}catch(e){this.state=previous;this.notify(e instanceof Error?e.message:translate('Não foi possível lançar as despesas.'));}finally{this.busy=false;}}
  async toggleRecurring(rule:RecurringExpense){if(this.busy)return;const previous=this.state;this.busy=true;try{this.state={...this.state,recurringExpenses:this.recurringRules.map(r=>r.id===rule.id?{...r,active:!r.active}:r)};await this.persist();this.notify(rule.active?translate('Despesa fixa pausada.'):translate('Despesa fixa reativada.'));}catch(e){this.state=previous;this.notify(e instanceof Error?e.message:translate('Não foi possível alterar.'));}finally{this.busy=false;}}
  recurringSyncError='';
  private recurringSyncBusy=false;
  private recurringTimer:ReturnType<typeof setInterval>|undefined;
  ngOnInit(){this.zone.runOutsideAngular(()=>{this.recurringTimer=setInterval(()=>{this.zone.run(()=>{void this.syncRecurringWhenDue();});},60_000);});}
  ngOnDestroy(){if(this.recurringTimer!==undefined)clearInterval(this.recurringTimer);}
  recurringToday(){return recurringToday();}
  @HostListener('window:focus') onFocus(){void this.syncRecurringWhenDue();}
  @HostListener('document:visibilitychange') onVisibilityChange(){if(document.visibilityState==='visible')void this.syncRecurringWhenDue();}
  async syncRecurringWhenDue(){
    if(!this.user||!this.dataReady||this.busy||this.authBusy||this.modal||this.recurringSyncBusy)return;
    const today=this.recurringToday();
    if(!dueRecurringThroughDate(this.recurringRules,this.state.transactions,today.slice(0,7),today).length)return;
    const user=this.user;this.recurringSyncBusy=true;this.busy=true;
    try{const saved=await siteAuth.syncRecurring<State>();if(this.user!==user)return;this.state=saved.state;this.revision=saved.revision;this.recurringSyncError='';}
    catch(error){if(this.user===user)this.recurringSyncError=error instanceof Error?error.message:translate('Não foi possível atualizar os gastos fixos. Tente novamente.');}
    finally{this.recurringSyncBusy=false;this.busy=false;}
  }
  private transactionKey = this.uuid();
  private returnFocus:HTMLElement|null=null;
  private toastTimer:ReturnType<typeof setTimeout>|undefined;
  get title(){return this.navigation.find(v=>v.key===this.view)!.label;}
  readonly accountInWallet=isWalletAccount;
  get walletAccounts(){return this.state.accounts.filter(isWalletAccount);}
  get separateAccounts(){return this.state.accounts.filter(a=>!isWalletAccount(a));}
  get walletTransactions(){const ids=new Set(this.walletAccounts.map(a=>a.id));return this.state.transactions.filter(t=>ids.has(t.accountId));}
  get summary(){return summarize(this.walletTransactions,this.month);}
  get separateBalance(){return this.separateAccounts.reduce((sum,a)=>sum+this.accountBalance(a),0);}
  get mainAccount():Account|null{return this.walletAccounts[0]??null;}
  get totalBalance(){return this.walletAccounts.reduce((s,a)=>s+this.accountBalance(a),0);}
  get savingsRate(){return this.summary.incomeCents>0?Math.round((this.summary.incomeCents-this.summary.expenseCents)/this.summary.incomeCents*100):0;}
  get monthLabel(){return new Intl.DateTimeFormat(formatLocale(),{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(this.month+'-02T12:00:00Z'));}
  get filteredTransactions(){const accounts=this.filterAccount==='ALL'?null:new Set(this.filterAccount==='WALLET'?this.walletAccounts.map(a=>a.id):this.filterAccount==='SEPARATE'?this.separateAccounts.map(a=>a.id):[this.filterAccount]);return this.state.transactions.filter(t=>t.date.startsWith(this.month)&&(this.filterType==='ALL'||t.type===this.filterType)&&(!accounts||accounts.has(t.accountId))&&(!this.search||[t.description,t.category,translate(t.category),this.accountName(t.accountId)].join(' ').toLocaleLowerCase('pt-BR').includes(this.search.toLocaleLowerCase('pt-BR')))).sort((a,b)=>b.date.localeCompare(a.date));}
  get recentTransactions(){return this.walletTransactions.filter(t=>t.date.startsWith(this.month)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);}
  get expenseCategories(){const all=new Map<string,number>();for(const t of this.walletTransactions){if(t.type==='EXPENSE'&&!t.reversedAt&&t.date.startsWith(this.month))all.set(t.category,(all.get(t.category)||0)+t.amountCents);}const sorted=[...all].map(([name,total])=>({name,total})).sort((a,b)=>b.total-a.total);return sorted.length>4?[...sorted.slice(0,3),{name:translate('Demais categorias'),total:sorted.slice(3).reduce((sum,c)=>sum+c.total,0)}]:sorted;}
  get graph(){const dates=Array.from({length:6},(_,i)=>{const d=new Date(this.month+'-02T12:00:00Z');d.setUTCMonth(d.getUTCMonth()-5+i);return d.toISOString().slice(0,7);});const vals=dates.filter(m=>m>='2000-01').map(m=>({month:m,...summarize(this.walletTransactions,m)}));const max=Math.max(100000,...vals.flatMap(v=>[v.incomeCents,v.expenseCents]));return vals.map(v=>({...v,incomeHeight:Math.max(2,v.incomeCents/max*100),expenseHeight:Math.max(2,v.expenseCents/max*100),label:new Intl.DateTimeFormat(formatLocale(),{month:'short',timeZone:'UTC'}).format(new Date(v.month+'-02T12:00:00Z')).replace('.','')}));}
  private uuid():string{if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');}
  localToday(){const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);}
  money(value:number){return this.hideValues?'••••••':new Intl.NumberFormat(formatLocale(),{style:'currency',currency:'BRL'}).format(value/100);}
  dateLabel(date:string){return new Intl.DateTimeFormat(formatLocale(),{day:'2-digit',month:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));}
  accountName(id:string){return this.state.accounts.find(a=>a.id===id)?.name||translate('Conta indisponível');}
  accountBalance(a:Account){return balance(a.openingBalanceCents,this.state.transactions.filter(t=>t.accountId===a.id));}
  percent(value:number,total:number){return total>0?Math.min(100,Math.round(value/total*100)):0;}
  categoryIcon(c:string){return ({'Alimentação':'food','Moradia':'home','Transporte':'car','Compras':'bag','Saúde':'heart','Lazer':'sparkles','Educação':'book','Salário':'income','Freelance':'briefcase',[FIXED_EXPENSE_CATEGORY]:'recurring',[GOAL_CATEGORY]:'goals'} as Record<string,string>)[c]||'circle';}
  navigate(v:View){if(!this.user||!this.dataReady)return;this.view=v;this.mobileMenu=false;this.search='';this.filterType='ALL';this.filterAccount='ALL';if(v==='stocks')this.selectStockTab('portfolio');}
  changeMonth(delta:number){const d=new Date(this.month+'-02T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);this.month=d.toISOString().slice(0,7);}
  chooseMonth(){if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(this.month))this.month=this.localToday().slice(0,7);}
  openModal(kind:NonNullable<AppComponent['modal']>,item?:Goal){
    if(this.busy||!this.user||!this.dataReady)return;
    this.resumeTransactionAfterSetup=kind==='transaction'&&!this.state.accounts.length;
    if(this.resumeTransactionAfterSetup)kind='account';
    this.editingAccountId='';this.editingTransactionId='';
    this.accountOnboarding=kind==='account'&&!this.state.accounts.length;
    this.returnFocus=document.activeElement as HTMLElement;this.modal=kind;this.error='';if(kind==='transaction')this.transactionKey=this.uuid();
    this.draft={description:'',amount:'',type:'EXPENSE',category:'Alimentação',accountId:defaultAccountId(this.state.accounts),date:this.localToday(),name:'',institution:'',color:'#8052cb',opening:'0',target:'',saved:'0',goalId:'',balanceGroup:'WALLET' as AccountBalanceGroup,fixedCategory:'Moradia',fixedFrequency:'MONTHLY' as RecurringFrequency};
    if(kind==='progress'&&item){this.draft.goalId=item.id;this.draft.name=item.name;}
    setTimeout(()=>(document.querySelector<HTMLElement>('.dialog input, .dialog select, .dialog app-select-field button')||document.querySelector<HTMLElement>('.dialog button'))?.focus());
  }
  openAccount(account:Account){
    this.openModal('account');if(this.modal!=='account'||this.busy)return;
    this.editingAccountId=account.id;
    this.draft={...this.draft,name:account.name,institution:account.institution,color:account.color,opening:(account.openingBalanceCents/100).toFixed(2).replace('.',','),balanceGroup:account.balanceGroup??'WALLET'};
  }
  get accountDeleteTransactions(){return this.state.transactions.filter(t=>t.accountId===this.pendingDeleteAccount?.id).length;}
  get accountDeleteRecurring(){return this.recurringRules.filter(r=>r.accountId===this.pendingDeleteAccount?.id).length;}
  askDeleteAccount(account:Account){
    if(this.busy||!this.user||!this.dataReady)return;
    this.openModal('deleteAccount');this.pendingDeleteAccount=account;this.accountDeleteConfirmed=false;
  }
  closeModal(){if(this.busy)return;this.modal=null;this.editingAccountId='';this.editingTransactionId='';this.pendingDeleteAccount=null;this.accountDeleteConfirmed=false;this.accountOnboarding=false;this.resumeTransactionAfterSetup=false;this.error='';const target=this.returnFocus;setTimeout(()=>{if(!this.modal&&target?.isConnected)target.focus();});}
  @HostListener('document:keydown',['$event']) onKey(event:KeyboardEvent){if(event.key==='Escape'){this.closeModal();this.mobileMenu=false;}if(event.key==='Tab'&&this.modal){const items=Array.from(document.querySelectorAll<HTMLElement>('.dialog button:not([disabled]):not([tabindex="-1"]),.dialog input:not([disabled]),.dialog select:not([disabled]),.dialog summary,.dialog a[href]')).filter(el=>el.offsetParent!==null);const first=items[0],last=items[items.length-1];if(!items.length){event.preventDefault();document.querySelector<HTMLElement>('.dialog')?.focus();}else if(event.shiftKey&&(document.activeElement===first||document.activeElement===document.querySelector('.dialog'))){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}
  notify(message:string){this.toast=message;clearTimeout(this.toastTimer);this.toastTimer=setTimeout(()=>this.toast='',4500);}
  openTransaction(t:Transaction){
    if(t.reversedAt||this.busy||!this.user||!this.dataReady)return;
    this.openModal('transaction');if(this.modal!=='transaction')return;
    this.editingTransactionId=t.id;this.transactionKey=t.idempotencyKey;
    this.draft={...this.draft,description:t.description,amount:(t.amountCents/100).toFixed(2).replace('.',','),type:t.type,category:t.category,accountId:t.accountId,date:t.date};
  }
  get editingTransactionFromRule(){return !!this.state.transactions.find(t=>t.id===this.editingTransactionId)?.recurringRuleId;}
  get editingGoalTransaction(){return this.state.transactions.find(t=>t.id===this.editingTransactionId&&t.goalId)??null;}
  readonly fixedExpenseCategory=FIXED_EXPENSE_CATEGORY;
  readonly goalCategory=GOAL_CATEGORY;
  get goalOptions():SelectOption[]{return this.state.goals.map(g=>({value:g.id,label:g.name,localize:false,description:this.money(g.savedCents)+' / '+this.money(g.targetCents),icon:'goals'}));}
  goalName(id?:string){return this.state.goals.find(g=>g.id===id)?.name??'';}
  get selectedGoal(){return this.state.goals.find(g=>g.id===this.draft.goalId)??null;}
  /** Escolher "Sonhos e metas" já seleciona a primeira meta; "Gasto fixo" mantém a categoria real escolhida à parte. */
  chooseTransactionCategory(value:string){this.draft.category=value;if(value===GOAL_CATEGORY&&!this.state.goals.some(g=>g.id===this.draft.goalId))this.draft.goalId=this.state.goals[0]?.id??'';}
  private async persist(){if(!this.user||!this.dataReady)throw new Error(translate('Entre na sua conta e carregue os dados antes de salvar.'));const saved=await siteAuth.saveFinance(this.state,this.revision);this.state=saved.state;this.revision=saved.revision;}
  async save(){if(this.busy||!this.user||!this.dataReady||!this.modal)return;const previous=this.state;this.error='';this.busy=true;let savedMessage='';try{
    if(this.modal==='deleteAccount'){
      const id=this.pendingDeleteAccount?.id;
      if(!id||!this.state.accounts.some(a=>a.id===id))throw new Error(translate('Conta não encontrada. Recarregue seus dados.'));
      if(!this.accountDeleteConfirmed)throw new Error(translate('Confirme a exclusão da conta e dos registros vinculados.'));
      this.state={...this.state,accounts:this.state.accounts.filter(a=>a.id!==id),transactions:this.state.transactions.filter(t=>t.accountId!==id),...(this.state.recurringExpenses===undefined?{}:{recurringExpenses:this.recurringRules.filter(r=>r.accountId!==id)})};
      await this.persist();
      if(this.filterAccount===id)this.filterAccount='ALL';
      this.busy=false;this.closeModal();this.notify(translate('Conta e registros vinculados excluídos.'));return;
    }else if(this.modal==='fixedIncome'){
      const row=fixedIncomeFromDraft(this.investmentDraft,this.investmentDraft.id||this.uuid());
      if(this.investmentDraft.id&&!this.fixedIncomeInvestments.some(item=>item.id===row.id))throw new Error(translate('O investimento não foi encontrado. Recarregue os dados.'));
      const investments=this.investmentDraft.id?this.fixedIncomeInvestments.map(item=>item.id===row.id?row:item):[...this.fixedIncomeInvestments,row];
      if(investments.length>200)throw new Error(translate('O limite é de 200 registros de renda fixa.'));
      this.state={...this.state,investments};
    }else if(this.modal==='recurring'){
      const d=this.recurringDraft;const amountCents=parseMoneyToCents(d.amount);validateAmount(amountCents);
      if(!this.state.accounts.some(a=>a.id===d.accountId))throw new Error(translate('Selecione uma conta válida.'));
      if(!d.description.trim()||d.description.length>120)throw new Error(translate('Informe uma descrição de até 120 caracteres.'));
      if(!Number.isInteger(Number(d.day))||Number(d.day)<1||Number(d.day)>31)throw new Error(translate('O dia deve estar entre 1 e 31.'));
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.startMonth)||d.endMonth&&(!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.endMonth)||d.endMonth<d.startMonth))throw new Error(translate('Confira os meses de início e término.'));
      const rule:RecurringExpense={id:d.id||this.uuid(),accountId:d.accountId,description:d.description.trim(),category:d.category,amountCents,day:Number(d.day),startMonth:d.startMonth,...(d.endMonth?{endMonth:d.endMonth}:{}),active:d.active,...(d.frequency==='ANNUAL'?{frequency:'ANNUAL' as const}:{})};
      this.state={...this.state,recurringExpenses:d.id?this.recurringRules.map(r=>r.id===d.id?rule:r):[...this.recurringRules,rule]};
    }else if(this.modal==='deleteFixedIncome'){
      if(!this.pendingDeleteInvestment)throw new Error(translate('Selecione um investimento.'));
      this.state={...this.state,investments:this.fixedIncomeInvestments.filter(item=>item.id!==this.pendingDeleteInvestment!.id)};
    }else if(this.modal==='holding'){
      const ticker=this.holdingDraft.ticker.trim().toUpperCase();if(!/^[A-Z0-9]{4}\d{1,2}F?$/.test(ticker))throw new Error(translate('Use um ticker brasileiro, como PETR4, TAEE11 ou PETR4F.'));
      if(!/^\d+$/.test(this.holdingDraft.quantity.trim()))throw new Error(translate('Informe uma quantidade inteira de cotas ou ações.'));
      const quantity=Number(this.holdingDraft.quantity);if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000)throw new Error(translate('A quantidade deve ser de 1 a 1.000.000 de cotas ou ações.'));
      const averagePriceCents=this.holdingDraft.unknownCost?null:parseMoneyToCents(this.holdingDraft.averagePrice);
      if(this.holdings.some(h=>h.ticker===ticker&&h.id!==this.holdingDraft.id))throw new Error(translate('Este ticker já está na carteira. Edite a posição existente.'));
      const holding:Holding={id:this.holdingDraft.id||this.uuid(),ticker,quantity,averagePriceCents};stockPosition(holding,this.quotes.find(q=>q.ticker===ticker));
      const next=this.holdingDraft.id?this.holdings.map(h=>h.id===holding.id?holding:h):[...this.holdings,holding];await this.commitHoldings(next);this.busy=false;this.closeModal();this.notify(translate('Posição salva na sua conta.'));void this.loadPortfolioQuotes();return;
    }else if(this.modal==='deleteHolding'){
      await this.commitHoldings(this.holdings.filter(h=>h.id!==this.pendingDelete?.id));this.pendingDelete=null;this.busy=false;this.closeModal();this.notify(translate('Posição removida da carteira.'));return;
    }else if(this.modal==='transaction'){
      const cents=parseMoneyToCents(this.draft.amount);validateAmount(cents);validateDate(this.draft.date);
      if(!this.draft.description.trim())throw new Error(translate('Informe uma descrição.'));if(!this.state.accounts.some(a=>a.id===this.draft.accountId))throw new Error(translate('Selecione uma conta.'));
      const kind=this.draft.type==='EXPENSE'&&!this.editingTransactionId?this.draft.category:'';
      const fixed=kind===FIXED_EXPENSE_CATEGORY,toGoal=kind===GOAL_CATEGORY;
      const fields={accountId:this.draft.accountId,description:this.draft.description.trim(),amountCents:cents,type:this.draft.type as 'INCOME'|'EXPENSE',category:fixed?this.draft.fixedCategory:this.draft.category,date:this.draft.date};
      if(this.editingTransactionId){
        const original=this.state.transactions.find(item=>item.id===this.editingTransactionId);
        if(!original)throw new Error(translate('Lançamento não encontrado. Recarregue seus dados.'));
        if(original.reversedAt)throw new Error(translate('Lançamentos estornados não podem ser editados.'));
        if(original.recurringRuleId&&(fields.type!=='EXPENSE'||!fields.date.startsWith(original.recurringMonth+'-')))throw new Error(translate('Este lançamento veio de um gasto fixo. Ele precisa continuar sendo uma despesa dentro do mesmo mês de referência.'));
        let goals=this.state.goals;
        if(original.goalId){
          if(fields.type!=='EXPENSE'||fields.category!==original.category)throw new Error(translate('Este lançamento foi enviado para uma meta. Ele precisa continuar sendo essa despesa.'));
          const goal=goals.find(g=>g.id===original.goalId);
          if(goal){const savedCents=goal.savedCents-original.amountCents+cents;if(savedCents<0||savedCents>goal.targetCents)throw new Error(translate('O valor ultrapassa o que falta para a meta.'));goals=goals.map(g=>g.id===goal.id?{...g,savedCents}:g);}
        }
        const updated:Transaction={...original,...fields};
        this.state={...this.state,goals,transactions:this.state.transactions.map(item=>item.id===original.id?updated:item)};
        savedMessage=translate('Lançamento atualizado. Saldos recalculados.');
      }else{
        const t:Transaction={id:this.uuid(),...fields,idempotencyKey:this.transactionKey};
        let recurringExpenses=this.state.recurringExpenses,goals=this.state.goals;
        if(fixed){
          if(this.recurringRules.length>=100)throw new Error(translate('O limite é de 100 gastos fixos.'));
          const rule:RecurringExpense={id:this.uuid(),accountId:fields.accountId,description:fields.description,category:fields.category,amountCents:cents,day:Number(fields.date.slice(8,10)),startMonth:fields.date.slice(0,7),active:true,...(this.draft.fixedFrequency==='ANNUAL'?{frequency:'ANNUAL' as const}:{})};
          t.recurringRuleId=rule.id;t.recurringMonth=rule.startMonth;
          recurringExpenses=[...this.recurringRules,rule];
          savedMessage=translate('Lançamento salvo e gasto fixo criado.');
        }else if(toGoal){
          const goal=goals.find(g=>g.id===this.draft.goalId);
          if(!goal)throw new Error(translate('Escolha a meta que vai receber o valor.'));
          if(goal.savedCents+cents>goal.targetCents)throw new Error(translate('O valor ultrapassa o que falta para a meta.'));
          t.goalId=goal.id;
          goals=goals.map(g=>g.id===goal.id?{...g,savedCents:g.savedCents+cents}:g);
          savedMessage=translate('Valor enviado para a meta {0}.',[goal.name]);
        }
        this.state={...this.state,goals,transactions:[...this.state.transactions.filter(item=>item.id!==t.id),t],...(recurringExpenses===undefined?{}:{recurringExpenses})};
      }
    }else if(this.modal==='account'){
      const original=this.editingAccountId?this.state.accounts.find(a=>a.id===this.editingAccountId):null;
      if(this.editingAccountId&&!original)throw new Error(translate('Conta não encontrada. Recarregue seus dados.'));
      const account=createAccountFromDraft(this.draft,original?.id??this.uuid());
      if(original)account.openingBalanceCents=original.openingBalanceCents;
      this.state={...this.state,accounts:original?this.state.accounts.map(a=>a.id===original.id?{...a,...account}:a):[...this.state.accounts,account]};
    }else if(this.modal==='goal'){
      if(!this.draft.name.trim())throw new Error(translate('Dê um nome à sua meta.'));const targetCents=parseMoneyToCents(this.draft.target);validateAmount(targetCents);const savedCents=this.parseAllowZero(this.draft.saved);if(savedCents<0||savedCents>targetCents)throw new Error(translate('O valor guardado deve estar entre zero e o valor da meta.'));this.state={...this.state,goals:[...this.state.goals,{id:this.uuid(),name:this.draft.name.trim(),targetCents,savedCents,icon:'goals'}]};
    }else if(this.modal==='progress'){
      const amount=parseMoneyToCents(this.draft.amount);validateAmount(amount);const g=this.state.goals.find(g=>g.id===this.draft.goalId)!;if(g.savedCents+amount>g.targetCents)throw new Error(translate('O aporte ultrapassa o valor da meta.'));this.state={...this.state,goals:this.state.goals.map(goal=>goal.id===g.id?{...goal,savedCents:goal.savedCents+amount}:goal)};
    }

    await this.persist();
    const resumeTransaction=this.modal==='account'&&this.resumeTransactionAfterSetup;
    const createdPrincipal=this.modal==='account'&&this.accountOnboarding;
    const returnFocus=this.returnFocus;
    this.busy=false;this.closeModal();
    this.notify(createdPrincipal?translate('Conta principal salva. Você já pode registrar seus lançamentos.'):savedMessage||translate('Tudo certo! Alteração salva na sua conta.'));
    if(resumeTransaction){this.openModal('transaction');this.returnFocus=returnFocus;}
  }catch(error){this.state=previous;this.error=error instanceof Error?error.message:translate('Não foi possível salvar. Tente novamente.');}finally{this.busy=false;}}
  async reverse(t:Transaction){if(t.reversedAt||this.busy||!this.user)return;const previous=this.state;this.busy=true;try{const updated:Transaction={...t,reversedAt:new Date().toISOString()};const goals=t.goalId?this.state.goals.map(g=>g.id===t.goalId?{...g,savedCents:Math.max(0,g.savedCents-t.amountCents)}:g):this.state.goals;this.state={...this.state,goals,transactions:this.state.transactions.map(item=>item.id===t.id?updated:item)};await this.persist();this.notify(t.goalId?translate('Lançamento estornado. O valor voltou da meta para a conta.'):translate('Lançamento estornado. Saldo atualizado.'));}catch(error){this.state=previous;this.notify(error instanceof Error?error.message:translate('Não foi possível estornar.'));}finally{this.busy=false;}}
  exportData(){if(!this.user||!this.dataReady)return;try{downloadFinancialReportPdf(this.state.transactions.map(t=>({...t,account:this.accountName(t.accountId)})));this.notify(translate('Relatório financeiro em PDF gerado.'));}catch(error){this.notify(error instanceof Error?error.message:translate('Não foi possível gerar o PDF. Tente novamente.'));}}
  exportTransactionsPdf(){downloadTransactionsPdf(this.filteredTransactions.map(t=>({...t,account:this.accountName(t.accountId)})),this.month);this.notify(translate('PDF dos lançamentos gerado.'));}
  async importStatementRows(rows:ImportedStatementRow[]){
    if(this.busy||!this.user||!this.dataReady||!rows.length)return;
    const previous=this.state;this.busy=true;
    try{
      const seen=new Set(this.state.transactions.filter(t=>!t.reversedAt).map(t=>t.accountId+':'+statementFingerprint(t)));
      const added:Transaction[]=[];
      for(const row of rows){
        validateDate(row.date);validateAmount(row.amountCents);
        if(!this.state.accounts.some(a=>a.id===row.accountId)||!['INCOME','EXPENSE'].includes(row.type)||!this.categories.includes(row.category)||!row.description.trim()||row.description.length>120)throw new Error(translate('Revise as linhas do extrato antes de importar.'));
        const key=row.accountId+':'+statementFingerprint(row);if(seen.has(key))continue;seen.add(key);
        added.push({id:this.uuid(),idempotencyKey:this.uuid(),accountId:row.accountId,date:row.date,description:row.description.trim(),amountCents:row.amountCents,type:row.type,category:row.category});
      }
      if(!added.length){this.notify(translate('Todos os lançamentos selecionados já estão cadastrados.'));return;}
      if(this.state.transactions.length+added.length>2000)throw new Error(translate('Limite de 2.000 lançamentos atingido.'));
      this.state={...this.state,transactions:[...this.state.transactions,...added]};await this.persist();this.notify(added.length+translate(' lançamento(s) importado(s).'));
    }catch(error){this.state=previous;this.notify(error instanceof Error?error.message:translate('Não foi possível importar o extrato.'));}finally{this.busy=false;}
  }
  private parseAllowZero(input:string){return /^(?:0+)(?:,0{1,2})?$/.test(input.trim())?0:parseMoneyToCents(input);}
}
