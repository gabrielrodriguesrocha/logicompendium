/** Optional integration check: requires Playwright and an available Chromium. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium}=createRequire(import.meta.url)(process.env.LOGIC_ATLAS_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true,...(process.env.LOGIC_ATLAS_BROWSER_EXECUTABLE?{executablePath:process.env.LOGIC_ATLAS_BROWSER_EXECUTABLE}:{})});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  page.setDefaultTimeout(10000);
  const errors=[];
  const settleCamera=page=>page.waitForFunction(()=>!document.querySelector('svg.graph').__transition);
  const settleNeighborhood=page=>page.waitForFunction(()=>[...document.querySelectorAll('.node,.graph-edge,.graph-nodes')].every(el=>!el.__transition));
  page.on('pageerror',error=>errors.push(error.message));
  // All scripts and graph assets must work without third-party network requests.
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['127.0.0.1','localhost'].includes(url.hostname)?route.continue():route.abort();
  });
  await page.addInitScript(()=>{localStorage.setItem('logic-atlas:applied','obsolete browser draft');});
  await page.goto(process.argv[2]||'http://127.0.0.1:8000/');
  await page.locator('.node').first().waitFor();
  assert.equal(await page.evaluate(()=>globalThis.d3.version),'7.9.0');
  assert.equal(await page.locator('[data-view="editor"]').count(),0);
  const response=await page.request.get(new URL('./catalog.json',page.url()).href);
  const catalog=await response.json();
  assert.equal(await page.locator('.node').count(),catalog.logics.length);
  assert.equal(await page.locator('.edge-hit').count(),catalog.relations.length);

  // One-step isolation and composable filters work in both views.
  await page.locator('#compact-family').selectOption('Modal');
  const modal=catalog.logics.filter(l=>l.metadata.family==='Modal');
  assert.equal(await page.locator('.node').count(),modal.length);
  await page.locator('#logic-tag').selectOption('Normal modal');
  const normalModal=modal.filter(l=>l.metadata.tags?.includes('Normal modal'));
  assert.equal(await page.locator('.node').count(),normalModal.length);
  await page.locator('[data-view="catalog"]').first().click();
  assert.equal(await page.locator('.logic-card').count(),normalModal.length);
  await page.getByRole('button',{name:'Clear all filters',exact:true}).click();
  await page.getByRole('button',{name:'Show only Paraconsistent logics',exact:true}).click();
  await page.locator('#logic-tag').selectOption('LFI');
  await page.locator('#record-kind').selectOption('family');
  await page.locator('#lfi-filter').click();
  assert.equal(await page.locator('#compact-family').inputValue(),'Paraconsistent');
  assert.equal(await page.locator('#logic-tag').inputValue(),'LFI');
  assert.equal(await page.locator('.logic-card').count(),catalog.logics.filter(l=>l.metadata.family==='Paraconsistent'&&l.metadata.tags?.includes('LFI')&&l.metadata.properties?.record_kind==='Family').length);
  await page.getByRole('button',{name:'Clear all filters',exact:true}).click();
  await page.locator('[data-view="graph"]').first().click();
  assert.equal(await page.locator('.node').count(),catalog.logics.length);

  // Property labels must not apply block layout or capitalization to KaTeX spans.
  // Check both inline consistency formulas and long description-logic grammars.
  assert.equal(await page.locator('[data-node="Cn"]').count(),1);
  assert.equal(await page.locator('[data-node]').evaluateAll(nodes=>nodes.filter(node=>/^C\d+$/.test(node.dataset.node)).length),0);
  for(const id of ['Cn','SROIQ','KLFI1','PALFI1','UMLFI1']){
    await page.getByRole('button',{name:'Fit map',exact:true}).click();
    await settleCamera(page);
    await page.locator(`[data-node="${id}"]`).dblclick();
    await page.locator('#detail-dialog[open]').waitFor();
    const properties=page.locator('.property-grid');
    assert.ok(await properties.locator('.katex').count()>0);
    assert.equal(await properties.locator('.math-error').count(),0);
    await page.evaluate(()=>document.fonts.ready);
    const metrics=await properties.evaluate(grid=>({
      labels:[...grid.querySelectorAll('.property>span')].map(el=>({display:getComputedStyle(el).display,textTransform:getComputedStyle(el).textTransform})),
      formulas:[...grid.querySelectorAll('.katex')].map(el=>({display:getComputedStyle(el).display,textTransform:getComputedStyle(el).textTransform,margin:getComputedStyle(el).marginBottom})),
      contained:[...grid.querySelectorAll('.property')].every(el=>el.getBoundingClientRect().right<=grid.getBoundingClientRect().right+1),
    }));
    assert.ok(metrics.labels.every(label=>label.display==='block'&&label.textTransform==='capitalize'));
    assert.ok(metrics.formulas.every(formula=>formula.display==='inline'&&formula.textTransform==='none'&&formula.margin==='0px'));
    assert.ok(metrics.contained);
    if(id==='SROIQ'){
      await page.setViewportSize({width:390,height:844});
      assert.ok(await properties.evaluate(grid=>[...grid.querySelectorAll('.property')].every(el=>el.getBoundingClientRect().right<=grid.getBoundingClientRect().right+1)));
      await page.setViewportSize({width:1440,height:1100});
    }
    await page.keyboard.press('Escape');
  }

  async function assertCentered(page,id){
    await page.waitForFunction(id=>{
      const node=document.querySelector(`[data-node="${id}"] .node-box`).getBoundingClientRect();
      const map=document.querySelector('svg.graph').getBoundingClientRect();
      return Math.abs(node.x+node.width/2-map.x-map.width/2)<1&&Math.abs(node.y+node.height/2-map.y-map.height/2)<1&&node.width>=122;
    },id);
    // Wait for the D3 transition to finish before exercising another control.
    await page.waitForFunction(()=>!document.querySelector('svg.graph').__transition);
  }

  async function assertNeighborhoodFits(page){
    await settleCamera(page);await settleNeighborhood(page);
    assert.ok(await page.locator('svg.graph').evaluate(svg=>{
      const map=svg.getBoundingClientRect();
      const boxes=[...svg.querySelectorAll('.node:not(.exiting) .node-box')].map(node=>node.getBoundingClientRect());
      if(!boxes.length)return false;
      const left=Math.min(...boxes.map(b=>b.left)),right=Math.max(...boxes.map(b=>b.right));
      const top=Math.min(...boxes.map(b=>b.top)),bottom=Math.max(...boxes.map(b=>b.bottom));
      return left>=map.left&&right<=map.right&&top>=map.top&&bottom<=map.bottom&&
        Math.abs((left+right-map.left-map.right)/2)<1&&Math.abs((top+bottom-map.top-map.bottom)/2)<1;
    }),'The entire direct neighborhood should fit and be centered in the map');
  }

  // Selecting zooms and centers the node while retaining SVG and keyboard focus.
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  await settleCamera(page);
  const node=page.locator('[data-node="SROIQ"]');
  await page.evaluate(()=>{
    globalThis.retainedSVG=document.querySelector('svg.graph');
    globalThis.retainedNode=document.querySelector('[data-node="SROIQ"]');
  });
  const overviewScale=await page.evaluate(()=>d3.zoomTransform(document.querySelector('svg.graph')).k);
  await node.click();
  await assertCentered(page,'SROIQ');
  assert.ok(await page.evaluate(()=>d3.zoomTransform(document.querySelector('svg.graph')).k)>overviewScale);
  assert.equal(await node.getAttribute('aria-pressed'),'true');
  assert.ok(await page.evaluate(()=>retainedNode===document.querySelector('[data-node="SROIQ"]')&&retainedSVG===document.querySelector('svg.graph')));
  // Leaving a connection neighborhood restores the selected logic in the full map.
  for(const showAll of ['[data-action="focus"]','[data-action="unfocus"]']){
    await page.getByRole('button',{name:'Focus connections',exact:true}).click();
    await settleNeighborhood(page);
    assert.ok(await page.locator('.node').count()<catalog.logics.length);
    assert.equal(await node.getAttribute('aria-pressed'),'true');
    assert.ok(await page.locator('.edge-hit').evaluateAll((edges,relations)=>edges.every(edge=>{
      const relation=relations[Number(edge.parentElement.dataset.relation)];
      return relation.parent==='SROIQ'||relation.child==='SROIQ';
    }),catalog.relations),'Focused edges must touch the selected logic');
    await page.locator(showAll).click();
    assert.equal(await page.locator('.node').count(),catalog.logics.length);
    assert.equal(await page.locator('.node.selected').count(),1);
    assert.equal(await node.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#map-preview [data-detail]').getAttribute('data-detail'),'SROIQ');
    await assertCentered(page,'SROIQ');
  }
  await node.focus();await page.keyboard.press('Enter');
  await page.locator('#detail-dialog[open]').waitFor();
  assert.equal(await page.locator('#detail-content h2').textContent(),'SROIQ');
  await page.keyboard.press('Escape');
  await node.dblclick();await page.locator('#detail-dialog[open]').waitFor();
  await page.keyboard.press('Escape');

  // One D3 camera handles buttons, wheel gestures, dragging and Fit.
  const transform=()=>page.locator('#graph-scene').getAttribute('transform');
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  await settleCamera(page);
  const fitted=await transform();
  await node.click();
  await assertCentered(page,'SROIQ');
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await settleCamera(page);
  const zoomed=await transform();assert.notEqual(zoomed,fitted);
  const zoomScale=await page.evaluate(()=>d3.zoomTransform(document.querySelector('svg.graph')).k);
  await node.click();await assertCentered(page,'SROIQ');
  assert.equal(await page.evaluate(()=>d3.zoomTransform(document.querySelector('svg.graph')).k),zoomScale);
  const box=await page.locator('svg.graph').boundingBox();
  await page.mouse.move(box.x+25,box.y+25);await page.mouse.wheel(0,-200);
  await page.waitForFunction(previous=>document.querySelector('#graph-scene').getAttribute('transform')!==previous,zoomed);
  const wheeled=await transform();
  await page.mouse.move(box.x+25,box.y+25);await page.mouse.down();
  await page.mouse.move(box.x+80,box.y+55,{steps:5});await page.mouse.up();
  const released=await transform();
  assert.notEqual(released,wheeled);
  await settleCamera(page);
  assert.notEqual(await transform(),released,'A flick should coast after release');
  const beforeFit=await page.evaluate(()=>d3.zoomTransform(document.querySelector('svg.graph')).k);
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  assert.ok(await page.evaluate(()=>!!document.querySelector('svg.graph').__transition),'Fit should animate');
  await page.waitForFunction(start=>d3.zoomTransform(document.querySelector('svg.graph')).k<start,beforeFit);
  await settleCamera(page);
  assert.equal(await transform(),fitted);

  // New input cancels a flight immediately, and reduced motion removes animation.
  await node.click();await assertCentered(page,'SROIQ');
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  await page.mouse.move(box.x+25,box.y+25);await page.mouse.wheel(0,-120);
  await settleCamera(page);
  assert.notEqual(await transform(),fitted);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  assert.equal(await transform(),fitted);
  assert.equal(await page.evaluate(()=>!!document.querySelector('svg.graph').__transition),false);
  await page.mouse.move(box.x+25,box.y+25);await page.mouse.down();
  await page.mouse.move(box.x+85,box.y+55,{steps:5});await page.mouse.up();
  assert.equal(await page.evaluate(()=>!!document.querySelector('svg.graph').__transition),false);
  await page.emulateMedia({reducedMotion:'no-preference'});

  // Filtering updates joins and relationship indices without replacing the SVG.
  for(const family of new Set(catalog.logics.map(item=>item.metadata.family))){
    if(family!=='Description')await page.locator(`[data-family=${JSON.stringify(family)}]`).click();
  }
  assert.equal(await page.locator('.node').count(),catalog.logics.filter(l=>l.metadata.family==='Description').length);
  assert.ok(await page.evaluate(()=>retainedSVG===document.querySelector('svg.graph')&&retainedNode===document.querySelector('[data-node="SROIQ"]')));
  await page.getByRole('button',{name:/Filters/}).click();
  const expansions=page.locator('[data-type="language_extension"]');
  await expansions.uncheck();
  assert.equal(await page.locator('.edge.language_extension').count(),0);
  await expansions.check();
  const edge=page.locator('.edge-hit').first();
  const index=await edge.evaluate(path=>Number(path.parentElement.dataset.relation));
  const edgeData=catalog.relations[index];
  await edge.focus();await page.keyboard.press('Space');
  await page.locator('#detail-dialog[open]').waitFor();
  assert.ok((await page.locator('#detail-content').textContent()).includes(edgeData.description));
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:/Filters/}).click();
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  await settleCamera(page);
  const labelHit=await page.locator('.edge-label').evaluateAll(labels=>{
    for(const label of labels){
      const {x,y,width,height}=label.getBoundingClientRect();
      const point={x:x+width/2,y:y+height/2};
      if(document.elementFromPoint(point.x,point.y)===label){
        return {...point,index:Number(label.parentElement.dataset.relation)};
      }
    }
  });
  assert.ok(labelHit,'Expected a visible relationship label to click');
  await page.mouse.click(labelHit.x,labelHit.y);
  await page.locator('#detail-dialog[open]').waitFor();
  assert.ok((await page.locator('#detail-content').textContent()).includes(catalog.relations[labelHit.index].description));
  await page.keyboard.press('Escape');
  await page.locator('#search').fill('no-such-logic-xyz');
  await page.locator('#map-empty').waitFor({state:'visible'});
  assert.equal(await page.locator('.node').count(),0);
  assert.equal(await page.locator('.edge-hit').count(),0);
  await page.locator('#search').fill('');
  assert.ok(await page.locator('.node').count()>0);
  await page.locator('#search').blur();

  // Switching views disposes the old renderer and restores the map cleanly.
  await page.keyboard.press('2');await page.locator('.logic-card').first().waitFor();
  await page.locator('[data-compare="ALC"]').check();
  await page.locator('[data-compare="SROIQ"]').check();
  await page.locator('[data-view="graph"]').first().click();
  await page.locator('.node').first().waitFor();
  assert.equal(await page.locator('.node-comparison:not([display="none"])').count(),2);
  assert.equal(await page.locator('#logic-atlas-arrow').count(),1);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:/Filters/}).click();
  await page.locator('#compact-family').selectOption('Modal');
  assert.equal(await page.locator('.node').count(),modal.length);
  assert.ok(await page.locator('#logic-tag').isVisible());
  assert.ok(await page.locator('#record-kind').isVisible());
  await page.getByRole('button',{name:'Fit map',exact:true}).click();
  await settleCamera(page);
  assert.ok(await page.locator('svg.graph').isVisible());
  await page.getByRole('button',{name:/Filters/}).click();
  for(const viewport of [{width:390,height:844},{width:320,height:568},{width:844,height:390},{width:1440,height:1100}]){
    await page.setViewportSize(viewport);
    await page.waitForFunction(()=>{
      const svg=document.querySelector('svg.graph'),box=svg.getBoundingClientRect(),view=svg.viewBox.baseVal;
      return Math.abs(box.width-view.width)<1&&Math.abs(box.height-view.height)<1;
    });
    const bounds=await page.locator('svg.graph').boundingBox();
    assert.ok(bounds.x>=0&&bounds.x+bounds.width<=viewport.width+1);
    assert.ok(bounds.y>=0&&bounds.y+bounds.height<=viewport.height+1);
    assert.ok(bounds.width>=viewport.width*(viewport.width<=850?.98:.7));
    if(viewport.width<=520)assert.ok(bounds.height>=viewport.height*(viewport.width<=320?.5:.6));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'Fit map',exact:true}).click();
    await settleCamera(page);
    assert.ok(await page.locator('.node').evaluateAll(nodes=>nodes.every(node=>{
      const box=node.getBoundingClientRect(),map=document.querySelector('svg.graph').getBoundingClientRect();
      return box.left>=map.left&&box.right<=map.right&&box.top>=map.top&&box.bottom<=map.bottom;
    })));
    await page.screenshot({path:`/tmp/logicompendium-${viewport.width}x${viewport.height}.png`});
  }
  // Walk a chain with compact neighborhood redraws and a smooth camera.
  await page.getByRole('button',{name:'Fit map',exact:true}).click();await settleCamera(page);
  await page.locator('[data-node="K"]').click();await assertCentered(page,'K');
  await page.getByRole('button',{name:'Focus connections',exact:true}).click();
  await settleNeighborhood(page);
  for(const id of ['T','S4','S5']){
    const next=page.locator(`[data-node="${id}"]`);
    await next.evaluate(el=>globalThis.retainedNeighbor=el);
    const before=await next.locator('.node-box').boundingBox(),viewport=await page.locator('svg.graph').boundingBox();
    const beforeDistance=Math.hypot(before.x+before.width/2-viewport.x-viewport.width/2,before.y+before.height/2-viewport.y-viewport.height/2);
    await next.click();
    assert.ok(await next.evaluate(el=>el===globalThis.retainedNeighbor));
    const during=await next.locator('.node-box').boundingBox();
    const duringDistance=Math.hypot(during.x+during.width/2-viewport.x-viewport.width/2,during.y+during.height/2-viewport.y-viewport.height/2);
    assert.ok(duringDistance>beforeDistance*.5,'Centering should animate from the current camera');
    if(id!=='S5'){
      const entering=page.locator(`[data-node="${id==='T'?'S4':'S5'}"]`);
      assert.ok(Number(await entering.evaluate(el=>getComputedStyle(el).opacity))<1,'New neighbors should fade in');
    }
    await assertNeighborhoodFits(page);
    if(id==='S5'){
      const selected=await next.locator('.node-box').boundingBox();
      assert.ok(Math.abs(selected.x+selected.width/2-viewport.x-viewport.width/2)>20,'Fit should center the neighborhood rather than the selected endpoint');
    }
    const expected=catalog.relations.filter(r=>r.parent===id||r.child===id).filter(r=>modal.some(l=>l.logic_id===r.parent)&&modal.some(l=>l.logic_id===r.child));
    assert.equal(await page.locator('.edge-hit').count(),expected.length);
    assert.ok(await page.locator('.edge-hit').evaluateAll((edges,{relations,id})=>edges.every(edge=>{
      const r=relations[Number(edge.parentElement.dataset.relation)];return r.parent===id||r.child===id;
    }),{relations:catalog.relations,id}));
  }
  // Interrupted fades must revive retained elements without duplicates or stale exits.
  await page.evaluate(()=>{
    for(const id of ['S4','T','S4','T'])document.querySelector(`[data-node="${id}"]`).dispatchEvent(new MouseEvent('click',{bubbles:true}));
  });
  await assertNeighborhoodFits(page);
  assert.deepEqual(await page.locator('.node').evaluateAll(nodes=>nodes.map(node=>node.dataset.node).sort()),['K','S4','T']);
  assert.equal(await page.locator('.exiting').count(),0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('[data-node="S4"]').click();
  assert.equal(await page.locator('.exiting').count(),0);
  assert.equal(await page.locator('.node').evaluateAll(nodes=>nodes.some(node=>!!node.__transition)),false);
  await assertNeighborhoodFits(page);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.locator('[data-action="focus"]').click();await assertCentered(page,'S4');
  await page.getByRole('button',{name:'Expand map',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('svg.graph').clientHeight===innerHeight);
  assert.equal((await page.locator('svg.graph').boundingBox()).width,1440);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.map-expand').getAttribute('aria-pressed'),'false');
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  phone.on('pageerror',error=>errors.push(error.message));
  await phone.goto(page.url());
  await phone.locator('.node').first().waitFor();
  await phone.getByRole('button',{name:/Filters/}).tap();
  await phone.locator('#compact-family').selectOption('Modal');
  await phone.getByRole('button',{name:/Filters/}).tap();
  await phone.locator('[data-node="K"]').tap();
  await assertCentered(phone,'K');
  assert.equal(await phone.locator('[data-node="K"]').getAttribute('aria-pressed'),'true');
  await phone.getByRole('button',{name:'Focus connections',exact:true}).tap();
  await settleNeighborhood(phone);
  await phone.locator('[data-node="T"]').tap();await assertNeighborhoodFits(phone);
  await settleNeighborhood(phone);
  assert.equal(await phone.locator('.edge-hit').count(),2);
  const kBox=phone.locator('[data-node="K"] .node-box'),kBounds=await kBox.boundingBox();
  await kBox.tap({position:{x:kBounds.width/2,y:kBounds.height-8}});await assertNeighborhoodFits(phone);
  await settleNeighborhood(phone);
  await phone.locator('[data-action="focus"]').tap();
  assert.equal(await phone.locator('[data-node="K"]').getAttribute('aria-pressed'),'true');
  assert.equal(await phone.locator('.node').count(),modal.length);
  await assertCentered(phone,'K');
  await phone.getByRole('button',{name:/View system/}).tap();
  await phone.locator('#detail-dialog[open]').waitFor();
  await phone.getByRole('button',{name:'Close system details'}).tap();
  const touchCamera=await phone.locator('#graph-scene').getAttribute('transform');
  const touch=await phone.context().newCDPSession(phone);
  const map=await phone.locator('svg.graph').boundingBox(),cx=map.x+map.width/2,cy=map.y+map.height/2;
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:cx-30,y:cy,id:1},{x:cx+30,y:cy,id:2}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:cx-65,y:cy-20,id:1},{x:cx+65,y:cy+20,id:2}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.notEqual(await phone.locator('#graph-scene').getAttribute('transform'),touchCamera);
  assert.equal(await phone.evaluate(()=>!!document.querySelector('svg.graph').__transition),false,'Pinching must not cause pan momentum');
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:cx,y:cy,id:1}]});
  for(const offset of [10,30,60])await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:cx+offset,y:cy+10,id:1}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const touchRelease=await phone.locator('#graph-scene').getAttribute('transform');
  await settleCamera(phone);
  assert.notEqual(await phone.locator('#graph-scene').getAttribute('transform'),touchRelease,'A touch flick should coast after release');
  await phone.getByRole('button',{name:'Fit map',exact:true}).tap();
  await settleCamera(phone);
  const blank=await phone.locator('svg.graph').evaluate(svg=>{
    const {left,top,width,height}=svg.getBoundingClientRect();
    for(const offset of [.25,.35,.45,.55,.65,.75]){
      const x=left+width*offset,y=top+height*.35;
      if(document.elementFromPoint(x,y)===svg)return {x,y};
    }
    throw new Error('No clear spot to tap on the map');
  });
  const camera=()=>phone.locator('svg.graph').evaluate(svg=>{
    const {x,y,k}=d3.zoomTransform(svg);
    return {x,y,k};
  });
  const tap=async point=>{
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  };
  const beforeDoubleTap=await camera();
  await tap(blank);
  assert.deepEqual(await camera(),beforeDoubleTap,'A single background tap should leave the camera in place');
  await tap(blank);
  await settleCamera(phone);
  const afterDoubleTap=await camera();
  assert.equal(afterDoubleTap.k,Math.min(3,beforeDoubleTap.k*2));
  const localX=blank.x-map.x,localY=blank.y-map.y;
  assert.ok(Math.abs((localX-afterDoubleTap.x)/afterDoubleTap.k-(localX-beforeDoubleTap.x)/beforeDoubleTap.k)<2);
  assert.ok(Math.abs((localY-afterDoubleTap.y)/afterDoubleTap.k-(localY-beforeDoubleTap.y)/beforeDoubleTap.k)<2);
  assert.equal(await phone.locator('#detail-dialog[open]').count(),0);
  await phone.getByRole('button',{name:'Expand map',exact:true}).tap();
  await phone.waitForFunction(()=>document.querySelector('svg.graph').clientHeight===innerHeight);
  await phone.screenshot({path:'/tmp/logicompendium-mobile-expanded.png'});
  await phone.getByRole('button',{name:'Exit expanded map',exact:true}).tap();
  await phone.screenshot({path:'/tmp/logicompendium-mobile-touch.png'});
  await phone.close();
  // BLE must be laid out locally rather than inheriting the full graph's large gaps.
  const blePage=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  blePage.on('pageerror',error=>errors.push(error.message));
  await blePage.goto(page.url());await blePage.locator('[data-node="BLE"]').waitFor();
  await blePage.locator('[data-node="BLE"]').tap();await assertCentered(blePage,'BLE');
  await blePage.getByRole('button',{name:'Focus connections',exact:true}).tap();
  await assertNeighborhoodFits(blePage);
  const bleNeighbors=new Set(['BLE']);
  for(const {parent,child} of catalog.relations){
    if(parent==='BLE')bleNeighbors.add(child);
    if(child==='BLE')bleNeighbors.add(parent);
  }
  assert.deepEqual(await blePage.locator('.node').evaluateAll(nodes=>nodes.map(n=>n.dataset.node).sort()),[...bleNeighbors].sort());
  for(const viewport of [{width:390,height:844},{width:1440,height:1100}]){
    await blePage.setViewportSize(viewport);await assertNeighborhoodFits(blePage);
    const boxes=await blePage.locator('.node-box').evaluateAll(nodes=>nodes.map(node=>{
      const b=node.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height};
    }));
    assert.ok(boxes.every(b=>b.width>=100),'A small neighborhood should have readable nodes');
    assert.ok(boxes.every((box,index)=>boxes.slice(index+1).every(other=>
      box.x+box.width<=other.x||other.x+other.width<=box.x||
      box.y+box.height<=other.y||other.y+other.height<=box.y
    )),'BLE neighbors should have room for their labels');
    await blePage.screenshot({path:`/tmp/logicompendium-ble-${viewport.width}.png`});
  }
  await blePage.close();
  assert.deepEqual(errors,[]);
  console.log('Browser checks passed: property formula layout, offline D3 render, joins, selection, details, animated fit, pan momentum, motion preferences, interruption, filters, edge keyboard access, empty state, comparison, navigation, responsive viewport, expanded map and mobile touch gestures.');
}finally{
  await browser.close();
}
