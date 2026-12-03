import * as distribution from './vendor/d3/d3.min.js';

// The unmodified UMD distribution exposes a browser global or CommonJS exports.
// This bridge also permits importing the geometry helpers in Node tests.
const d3 = globalThis.d3 ?? distribution.default;
const WIDTH=1120, HEIGHT=530, MIN_SCALE=.001, MAX_SCALE=3;
const TAP_DURATION=250, DOUBLE_TAP_DELAY=350, TAP_MOVEMENT=10, DOUBLE_TAP_DISTANCE=30;

export function fitTransform(points,width=WIDTH,height=HEIGHT){
  if(!points.length)return d3.zoomIdentity;
  const minX=d3.min(points,p=>p[0])-100,maxX=d3.max(points,p=>p[0])+100;
  const minY=d3.min(points,p=>p[1])-65,maxY=d3.max(points,p=>p[1])+65;
  const k=Math.max(MIN_SCALE,Math.min(1.6,Math.max(1,width-48)/(maxX-minX),Math.max(1,height-48)/(maxY-minY)));
  return d3.zoomIdentity.translate(width/2-k*(minX+maxX)/2,height/2-k*(minY+maxY)/2).scale(k);
}

export function edgePath(a,b,index){
  const dx=b[0]-a[0],dy=b[1]-a[1],distance=Math.hypot(dx,dy)||1;
  const vertical=Math.abs(dy)>Math.abs(dx)*.65;
  const [sx,sy]=vertical?[a[0],a[1]+Math.sign(dy)*35]:[a[0]+Math.sign(dx)*61,a[1]];
  const [ex,ey]=vertical?[b[0],b[1]-Math.sign(dy)*39]:[b[0]-Math.sign(dx)*65,b[1]];
  const curve=Math.min(65,distance*.18)*(index%2?1:-1);
  const cx=(sx+ex)/2+dy/distance*curve,cy=(sy+ey)/2-dx/distance*curve;
  const path=d3.path();path.moveTo(sx,sy);path.quadraticCurveTo(cx,cy,ex,ey);
  return {d:path.toString(),mx:.25*sx+.5*cx+.25*ex,my:.25*sy+.5*cy+.25*ey};
}

/** Own SVG rendering and interaction; callers supply catalog labels and actions. */
export function createGraph(element,{name,label,familyColor,subtitle,onSelect,onOpen,onRelation,onTransform,transform}){
  let width=element.clientWidth||WIDTH,height=element.clientHeight||HEIGHT;
  let fitted=false;
  const svg=d3.select(element).attr('viewBox',`0 0 ${width} ${height}`)
    .attr('role','group').attr('aria-label','Interactive map of logical systems');
  const marker=svg.append('defs').append('marker').attr('id','logic-atlas-arrow')
    .attr('viewBox','0 0 10 10').attr('refX',8).attr('refY',5)
    .attr('markerWidth',5).attr('markerHeight',5).attr('orient','auto-start-reverse');
  marker.append('path').attr('d','M0,0L10,5L0,10Z').attr('fill','#b3bed0');
  const scene=svg.append('g').attr('id','graph-scene');
  const edgeLayer=scene.append('g').attr('class','graph-edges');
  const nodeLayer=scene.append('g').attr('class','graph-nodes');
  let points=[],nodePositions={},displayPositions={},pan=null;
  let touchStart=null,lastTap=null;
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  function animateTo(target,duration,ease=d3.easeCubicInOut){
    svg.interrupt();
    if(duration&&!reducedMotion.matches)svg.transition().duration(duration).ease(ease).call(behavior.transform,target);
    else svg.call(behavior.transform,target);
  }
  function coast(event){
    const release=pan;pan=null;
    if(!release||reducedMotion.matches||release.pinching||release.distance<4||
      !['mouseup','touchend'].includes(event.sourceEvent?.type)||performance.now()-release.time>80)return;
    const speed=Math.hypot(release.vx,release.vy);
    if(speed<.04)return;
    // Keep momentum short and bounded, even after a very fast flick.
    const travel=Math.min(140,speed*120),camera=d3.zoomTransform(element);
    animateTo(d3.zoomIdentity.translate(camera.x+release.vx/speed*travel,camera.y+release.vy/speed*travel).scale(camera.k),280,d3.easeCubicOut);
  }
  function scaleBy(factor,[x,y]=[width/2,height/2]){
    pan=null;lastTap=null;svg.interrupt();fitted=false;
    const camera=d3.zoomTransform(element),k=Math.max(MIN_SCALE,Math.min(MAX_SCALE,camera.k*factor));
    animateTo(d3.zoomIdentity.translate(x-(x-camera.x)*k/camera.k,y-(y-camera.y)*k/camera.k).scale(k),180);
  }
  function trackTap(event){
    const touch=event.touches[0];
    const background=event.touches.length===1&&!event.target.closest('[data-node],[data-relation]');
    if(event.type==='touchstart'&&background){
      touchStart={x:touch.clientX,y:touch.clientY,time:performance.now()};
    }else if(event.type!=='touchmove'||!touchStart||
      Math.hypot(touch.clientX-touchStart.x,touch.clientY-touchStart.y)>TAP_MOVEMENT){
      touchStart=null;lastTap=null;
    }
  }
  function finishTap(event){
    if(!touchStart||event?.type!=='touchend')return false;
    const start=touchStart;touchStart=null;
    const [touch]=event.changedTouches;
    const tap={x:touch.clientX,y:touch.clientY,time:performance.now()};
    if(tap.time-start.time>TAP_DURATION||Math.hypot(tap.x-start.x,tap.y-start.y)>TAP_MOVEMENT){
      lastTap=null;
      return false;
    }
    if(lastTap&&tap.time-lastTap.time<=DOUBLE_TAP_DELAY&&Math.hypot(tap.x-lastTap.x,tap.y-lastTap.y)<=DOUBLE_TAP_DISTANCE){
      scaleBy(2,d3.pointer(touch,element));
      return true;
    }
    lastTap=tap;
    return false;
  }
  const behavior=d3.zoom().extent(()=>[[0,0],[width,height]]).scaleExtent([MIN_SCALE,MAX_SCALE])
    .interpolate((a,b)=>{
      const x=d3.interpolateNumber(a[0],b[0]),y=d3.interpolateNumber(a[1],b[1]);
      const size=d3.interpolateNumber(Math.log(a[2]),Math.log(b[2]));
      return t=>[x(t),y(t),Math.exp(size(t))];
    })
    .clickDistance(4)
    .filter(event=>(!event.ctrlKey||event.type==='wheel')&&!event.button&&
      (event.type==='wheel'||event.type.startsWith('touch')||!event.target.closest('[data-node],[data-relation]')))
    .on('start.graph',event=>{
      if(event.sourceEvent){
        svg.interrupt();
        pan={x:event.transform.x,y:event.transform.y,k:event.transform.k,time:performance.now(),vx:0,vy:0,distance:0,pinching:false};
      }
      svg.classed('dragging',!!event.sourceEvent);
    })
    .on('zoom.graph',event=>{
      if(event.sourceEvent){
        fitted=false;
        if(pan){
          const source=event.sourceEvent,now=performance.now();
          if(source.touches?.length>1||Math.abs(event.transform.k-pan.k)>.000001)pan.pinching=true;
          if(['mousemove','touchmove'].includes(source.type)){
            const dt=Math.max(8,now-pan.time),dx=event.transform.x-pan.x,dy=event.transform.y-pan.y;
            pan.vx=.65*dx/dt+.35*pan.vx;pan.vy=.65*dy/dt+.35*pan.vy;
            pan.distance+=Math.hypot(dx,dy);
            pan.x=event.transform.x;pan.y=event.transform.y;pan.time=now;
          }
        }
      }
      scene.attr('transform',event.transform);
      onTransform?.({x:event.transform.x,y:event.transform.y,k:event.transform.k});
    })
    .on('end.graph',event=>{
      svg.classed('dragging',false);
      if(!finishTap(event.sourceEvent))coast(event);
    });
  svg.call(behavior).on('dblclick.zoom',null)
    // Observe touch movement before D3 consumes it for panning or pinching.
    .on('touchstart.tap touchmove.tap touchcancel.tap',trackTap,{capture:true,passive:true});
  svg.call(behavior.transform,d3.zoomIdentity.translate(transform?.x??0,transform?.y??0).scale(transform?.k??1));

  function fit({animate=false}={}){
    width=element.clientWidth||width;height=element.clientHeight||height;
    svg.attr('viewBox',`0 0 ${width} ${height}`);
    pan=null;lastTap=null;
    fitted=true;
    if(points.length)animateTo(fitTransform(points,width,height),animate?650:0);
  }
  // Match SVG units to CSS pixels so tall screens get a tall, usable camera.
  const observer=new ResizeObserver(()=>{
    const nextWidth=element.clientWidth,nextHeight=element.clientHeight;
    if(!nextWidth||!nextHeight||(nextWidth===width&&nextHeight===height))return;
    svg.interrupt();
    const camera=d3.zoomTransform(element),center=camera.invert([width/2,height/2]);
    width=nextWidth;height=nextHeight;
    svg.attr('viewBox',`0 0 ${width} ${height}`);
    if(fitted)fit();
    else svg.call(behavior.transform,d3.zoomIdentity.translate(width/2-center[0]*camera.k,height/2-center[1]*camera.k).scale(camera.k));
  });
  observer.observe(element);

  function update(logics,relations,positions,selected,compare,{animate=false,animateLayout=animate}={}){
    nodeLayer.interrupt('layout');
    const layoutDuration=animateLayout&&!reducedMotion.matches?420:0;
    const duration=animate&&!reducedMotion.matches?320:0;
    function retire(selection){
      selection.interrupt('visibility');
      if(!duration)return selection.remove();
      selection.classed('exiting',true).attr('aria-hidden','true').style('pointer-events','none');
      selection.attr('tabindex',null).selectAll('[tabindex]').attr('tabindex',-1);
      selection.selectAll('*').style('pointer-events','none');
      return selection.transition('visibility').duration(160).style('opacity',0).remove();
    }
    function reveal(selection){
      selection.interrupt('visibility').classed('exiting',false).attr('aria-hidden',null).style('pointer-events',null);
      selection.selectAll('*').style('pointer-events',null);
      if(duration)selection.transition('visibility').duration(duration).ease(d3.easeCubicInOut).style('opacity',1);
      else selection.style('opacity',1);
    }
    nodePositions=positions;
    points=logics.map(item=>positions[item.logic_id]);
    const movements=logics.map(item=>{
      const id=item.logic_id,target=positions[id];
      displayPositions[id]??=target;
      return {id,from:displayPositions[id],target,interpolate:d3.interpolateArray(displayPositions[id],target)};
    });
    const edges=edgeLayer.selectAll('g.graph-edge').data(relations,r=>r.index).join(enter=>{
      const group=enter.append('g').attr('class','graph-edge').style('opacity',duration?0:1);
      group.append('path').attr('class','edge');
      group.append('path').attr('class','edge-hit').attr('tabindex',0).attr('role','button').append('title');
      group.append('text').attr('class','edge-label').attr('text-anchor','middle').attr('aria-hidden','true');
      return group;
    },update=>update,retire);
    reveal(edges);
    edges.each(function(item){
      const r=item.relation,group=d3.select(this);
      group.select('path.edge').attr('class',`edge ${r.relation_type}`)
        .attr('marker-end',r.relation_type==='equivalence'?null:'url(#logic-atlas-arrow)');
      group.attr('data-relation',item.index)
        .on('click.graph',event=>{event.stopPropagation();onRelation(item.index);});
      group.select('path.edge-hit').attr('tabindex',0)
        .attr('aria-label',`${name(r.parent)} to ${name(r.child)}: ${label(r.relation_type)}`)
        .on('keydown.graph',event=>{
          if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();onRelation(item.index);}
        })
        .select('title').text(r.description||label(r.relation_type));
      group.select('text.edge-label').text(r.relation_type==='equivalence'?'≃ equivalent':label(r.relation_type));
    });
    const nodes=nodeLayer.selectAll('g.node').data(logics,item=>item.logic_id).join(enter=>{
      const node=enter.append('g').attr('class','node').style('opacity',duration?0:1).attr('role','button').attr('tabindex',0);
      node.append('title');
      node.append('rect').attr('class','node-box').attr('x',-61).attr('y',-35)
        .attr('width',122).attr('height',70).attr('rx',7).attr('fill','white').attr('stroke','#e1e5ed');
      node.append('rect').attr('class','node-accent').attr('x',-61).attr('y',-35)
        .attr('width',3).attr('height',70).attr('rx',1.5).attr('opacity',.6);
      for(const [className,y] of [['node-symbol',-8],['node-subtitle',7],['node-pill',23]]){
        node.append('text').attr('class',className).attr('text-anchor','middle').attr('y',y);
      }
      const badge=node.append('g').attr('class','node-comparison');
      badge.append('circle').attr('cx',52).attr('cy',-27).attr('r',8).attr('fill','#7f8dd1');
      badge.append('text').attr('x',52).attr('y',-24).attr('fill','white')
        .attr('text-anchor','middle').attr('font-size',11).text('✓');
      return node;
    },update=>update,retire);
    reveal(nodes);
    nodes.attr('tabindex',0).attr('data-node',item=>item.logic_id)
      .style('--family-color',item=>familyColor(item.metadata.family))
      .classed('selected',item=>selected===item.logic_id)
      .classed('family-record',item=>item.metadata.properties?.record_kind==='Family')
      .attr('aria-label',item=>`${name(item.logic_id)}: ${item.metadata.name}. Enter to view details.`)
      .attr('aria-pressed',item=>String(selected===item.logic_id))
      .on('click.graph',(event,item)=>{event.stopPropagation();onSelect(item.logic_id);})
      .on('dblclick.graph',(event,item)=>{event.preventDefault();event.stopPropagation();svg.interrupt();onOpen(item.logic_id);})
      .on('keydown.graph',(event,item)=>{
        if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();svg.interrupt();onOpen(item.logic_id);}
      });
    nodes.select('title').text(item=>item.metadata.name);
    nodes.select('.node-accent').attr('fill',item=>familyColor(item.metadata.family));
    nodes.select('.node-symbol').text(item=>name(item.logic_id));
    nodes.select('.node-subtitle').text(item=>subtitle(item).slice(0,20));
    nodes.select('.node-pill').text(item=>item.metadata.properties?.record_kind==='Family'?'Family / framework':item.metadata.tags?.[0]||item.metadata.family);
    nodes.select('.node-comparison').attr('display',item=>compare.has(item.logic_id)?null:'none');
    // Move nodes and redraw their attached edges from the same interpolated positions.
    function draw(){
      nodeLayer.selectAll('g.node').attr('transform',item=>`translate(${displayPositions[item.logic_id]})`);
      edgeLayer.selectAll('g.graph-edge').each(function(item){
        const r=item.relation,group=d3.select(this),geometry=edgePath(displayPositions[r.parent],displayPositions[r.child],item.index);
        group.selectAll('path').attr('d',geometry.d);
        group.select('text.edge-label').attr('x',geometry.mx).attr('y',geometry.my-7);
      });
    }
    if(layoutDuration&&movements.some(({from,target})=>from[0]!==target[0]||from[1]!==target[1])){
      draw();
      nodeLayer.transition('layout').duration(layoutDuration).ease(d3.easeCubicInOut).tween('positions',()=>t=>{
        for(const {id,interpolate} of movements)displayPositions[id]=interpolate(t);
        draw();
      });
    }else{
      for(const {id,target} of movements)displayPositions[id]=target;
      draw();
    }
  }

  return {
    update,
    fit,
    focus(id){
      const point=nodePositions[id];
      if(!point)return;
      fitted=false;
      // Selection can resize the preview; use the resulting map dimensions.
      width=element.clientWidth||width;height=element.clientHeight||height;
      svg.attr('viewBox',`0 0 ${width} ${height}`);
      const k=Math.max(d3.zoomTransform(element).k,Math.min(1.6,(width-48)/122,(height-48)/70));
      const target=d3.zoomIdentity.translate(width/2-point[0]*k,height/2-point[1]*k).scale(k);
      pan=null;
      animateTo(target,420);
    },
    scaleBy,
    destroy(){svg.interrupt();observer.disconnect();svg.selectAll('*').interrupt('visibility').interrupt('layout');svg.on('.zoom',null).on('.tap',null).classed('dragging',false);svg.selectAll('*').on('.graph',null).remove();},
  };
}
