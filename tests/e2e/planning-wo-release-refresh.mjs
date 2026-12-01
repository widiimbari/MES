// Regression for release recovery and stale work-order status. All requests use local fixtures.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
if(!process.env.PLAYWRIGHT_BROWSERS_PATH&&existsSync(join(root,'build/playwright')))process.env.PLAYWRIGHT_BROWSERS_PATH=join(root,'build/playwright');
const {chromium,expect}=await import('playwright/test');
const origin='http://127.0.0.1:40029',wo='WO-FOCUS-10K',id='33333333-3333-4333-8333-333333333333';
const order={wo,quantity:10000,meter:{code:'TEST',model:'Synthetic',phases:1,profile:'NON_STS',specification:'',ratings:null}};
for(const width of [375,1280])test(`release recovery and same-WO refresh at ${width}px`,async()=>{
  const browser=await chromium.launch();
  try{
    const ctx=await browser.newContext({viewport:{width,height:800},reducedMotion:'reduce'});
    await ctx.addInitScript(()=>localStorage.setItem('mes.language','id'));
    const detail={id,order_no:wo,order_name:'Synthetic',status:'Draft',version:1,attribute_version:null,attribute_definitions:[],attributes:{},model_revision_id:1,route_version_id:1,planned_qty:10000,allocation:{count:10000,barcode_start:'B1',barcode_end:'B10000',serial_start:'S1',serial_end:'S10000'}};
    const posts=[],errors=[],reads=new Map();let failRead=false;
    async function setup(page,sim=false){
      page.on('pageerror',err=>errors.push(err.message));
      await page.route('**/*',async r=>{
        const u=new URL(r.request().url()); if(u.origin!==origin)return r.abort();
        const file={'/':'index.html','/portal.js':'portal.js','/portal.css':'portal.css'}[u.pathname];
        const dist=sim?(process.env.MES_SIMULATOR_DIST||join(root,'apps/portal/dist-simulator')):(process.env.MES_PORTAL_DIST||join(root,'apps/portal/dist'));
        if(file)return r.fulfill({path:join(dist,file)});
        const path=u.pathname.replace('/api/v1/','');const send=(json,status=200)=>r.fulfill({status,json});
        if(r.request().method()==='POST'){
          assert.equal(path,`planning/work-orders/${id}/release`);posts.push(r.request().postDataJSON().version);
          if(posts.length===1){detail.version++;return send({error:'STALE_VERSION'},409);}
          assert.equal(posts.length,2);detail.status='Released';detail.version++;failRead=true;return send(detail);
        }
        if(path==='planning/work-orders'&&u.searchParams.has('order_no')){assert.equal(u.searchParams.get('order_no'),wo);reads.set(page,(reads.get(page)||0)+1);return send({items:[detail],total:1});}
        if(path==='planning/work-orders')return send({items:[detail],total:1});
        if(path===`planning/work-orders/${id}`){if(failRead){failRead=false;return send({error:'Temporary read failure'},503);}return send(detail);}
        if(path==='session/permissions')return send(['planning.release']);
        if(path==='planning/work-order-attributes')return send({version:1,fields:[]});
        if(path==='work-orders')return send([order]);
        if(path===`work-orders/${wo}`)return send({order,total:0,units:[]});
        if(path.startsWith('raw/bom/'))return send({revision:1,lines:[]});
        if(path==='overview')return send({units:[]});
        if(path==='database-status')return send({});
        if(path.startsWith('registers/'))return send({headers:['Nomor'],items:[],total:0});
        return send([]);
      });
    }
    const p=await ctx.newPage(),prod=await ctx.newPage(),sim=await ctx.newPage();
    await Promise.all([setup(p),setup(prod),setup(sim,true)]);
    await Promise.all([p.goto(`${origin}/#planning/work-orders/drafts?id=${id}`),prod.goto(`${origin}/#production/execution/start?wo=${wo}`),sim.goto(`${origin}/#work-order/technics?wo=${wo}`)]);
    const status=page=>page.locator('[role="status"]').filter({hasText:'Status WO:'});
    await expect(status(prod)).toContainText(/Draf/i);await expect(status(sim)).toContainText(/Draf/i);
    const trigger=p.getByRole('button',{name:'Rilis WO',exact:true}),dialog=p.getByRole('dialog'),heading=p.getByRole('heading',{name:wo,exact:true});
    await trigger.press('Enter');await expect(dialog.getByRole('button',{name:'Batal'})).toBeFocused();await p.keyboard.press('Escape');await expect(trigger).toBeFocused();assert.deepEqual(posts,[]);
    async function confirm(){await trigger.press('Enter');await dialog.getByRole('button',{name:'Konfirmasi rilis'}).press('Enter');await expect(dialog).toHaveCount(0);}
    await confirm();const reload=p.getByRole('button',{name:'Muat ulang',exact:true});await expect(reload).toBeFocused();await p.keyboard.press('Enter');await expect(heading).toBeFocused();await expect(p.locator('.pm-editor-head')).toContainText('Revisi 2');
    await confirm();await expect(p.getByRole('button',{name:'Coba lagi',exact:true})).toBeFocused();await p.keyboard.press('Enter');await expect(heading).toBeFocused();await expect(p.locator('.pm-editor-head')).toContainText('Dirilis');
    const a=reads.get(prod),b=reads.get(sim);await status(prod).getByRole('button',{name:'Muat ulang'}).click();await sim.getByRole('button',{name:'Perbarui data WO'}).click();
    await expect(status(prod)).toContainText('Dirilis');await expect(status(sim)).toContainText('Dirilis');await expect(sim.locator('.pp-stages [aria-current=step]')).toHaveText('Dirilis');
    assert.deepEqual([reads.get(prod),reads.get(sim)],[a+1,b+1]);assert.deepEqual(posts,[1,2]);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
