"use strict";(()=>{var ce=Object.defineProperty;var de=(t,e,n)=>e in t?ce(t,e,{enumerable:!0,configurable:!0,writable:!0,value:n}):t[e]=n;var g=(t,e,n)=>de(t,typeof e!="symbol"?e+"":e,n);var T=class extends Error{constructor(){super(...arguments);g(this,"name","NormalizeError")}};var y=t=>typeof t=="object"&&t!==null&&!Array.isArray(t),k=t=>y(t)?t:{},D=t=>Array.isArray(t)?t:[],f=t=>typeof t=="string"?t:void 0,x=t=>typeof t=="number"&&Number.isFinite(t)?t:0,E=t=>typeof t=="number"&&Number.isInteger(t)&&t>=0?t:void 0;function j(t,e){return Object.hasOwn(t,e)?t[e]:"other"}var M=new Set(["stop","tool-calls"]),z=t=>JSON.stringify(t.length>80?`${t.slice(0,80)}...`:t),I=class{constructor(e){g(this,"options",e);g(this,"damagedData",!1)}warn(e){if(this.options.strict)throw new T(e);this.options.onWarning?.(e)}damage(e){this.damagedData=!0,this.warn(e)}object(e,n){return e===void 0?{}:y(e)?e:(this.damage(`${n} must be an object`),{})}array(e,n){return e===void 0?[]:Array.isArray(e)?e:(this.damage(`${n} must be an array`),[])}parseData(e){let n;try{n=JSON.parse(e)}catch{this.damagedData=!0,this.warn(`malformed JSON chunk: ${z(e)}`);return}if(y(n))return n;this.damagedData=!0,this.warn(`chunk is not a JSON object: ${z(e)}`)}},w=class{constructor(e){g(this,"ctx",e);g(this,"open",new Map);g(this,"closed",new Map);g(this,"names",new Map);g(this,"count",0)}generatedId(e){let n=e;for(let o=1;this.names.has(n);o++)n=`${e}_${o}`;return n}start(e,n){if(this.names.has(e)){this.ctx.warn(`duplicate tool call id ${e}`);return}return this.open.set(e,""),this.names.set(e,""),this.count++,this.setName(e,n)}setName(e,n){if(!n.trim()||this.names.get(e))return[];this.names.set(e,n);let o=this.open.get(e);return[{type:"tool-call-start",id:e,name:n},...o?[{type:"tool-call-delta",id:e,argsDelta:o}]:[]]}delta(e,n){let o=this.open.get(e);return o===void 0?(this.ctx.damage(`argument fragment for unknown tool call ${e}`),[]):n===""?[]:(this.open.set(e,o+n),this.names.get(e)?[{type:"tool-call-delta",id:e,argsDelta:n}]:[])}close(e){let n=this.open.get(e);n!==void 0&&(this.open.delete(e),this.closed.set(e,n))}closeAll(){for(let e of[...this.open.keys()])this.close(e)}hasOpen(){return this.open.size>0}settle(e){if(!M.has(e))return this.abandon(),[];let n=[...this.closed].flatMap(([o,l])=>this.names.get(o)?[this.report(o,l)]:(this.ctx.warn(`tool call ${o} is missing a function name`),[]));return this.closed.clear(),n}abandon(){this.open.clear(),this.closed.clear()}report(e,n){if(n==="")return{type:"tool-call-end",id:e,args:{}};let o;try{o=JSON.parse(n)}catch{return this.ctx.warn(`tool call ${e} arguments are not valid JSON: ${z(n)}`),{type:"tool-call-end",id:e,args:null}}return y(o)?{type:"tool-call-end",id:e,args:o}:(this.ctx.warn(`tool call ${e} arguments are not a JSON object: ${z(n)}`),{type:"tool-call-end",id:e,args:null})}},N=class{constructor(e,n,o){g(this,"ctx",e);g(this,"tools",n);g(this,"marker",o);g(this,"done",!1);g(this,"stopReason");g(this,"usage");g(this,"message")}get reason(){return this.stopReason}set reason(e){this.stopReason!==void 0&&!M.has(this.stopReason)||(this.stopReason=e)}complete(){return this.tools.count>0&&this.ctx.damagedData?this.abort("cannot complete tool calls after a damaged data payload",!1):this.reason===void 0?this.abort(`${this.marker} arrived without a stop reason`,!0):M.has(this.reason)&&this.tools.hasOpen()?this.abort(`${this.marker} arrived with an unclosed tool call`,!0):[...this.tools.settle(this.reason),...this.emit(this.reason,this.reason==="error"?this.message??"the provider's finish reason indicates an error":void 0)]}eof(){return this.done?[]:this.abort(`stream ended before ${this.marker}`,!0)}fail(e){return this.abort(e,!1)}abort(e,n){return this.done?[]:(n&&this.ctx.warn(e),this.tools.abandon(),this.emit("error",e))}emit(e,n){if(this.done)return[];this.done=!0;let o={type:"finish",reason:e};return this.usage&&(o.usage=this.usage),n!==void 0&&(o.error=n),[o]}};var ue={end_turn:"stop",stop_sequence:"stop",max_tokens:"length",model_context_window_exceeded:"length",tool_use:"tool-calls",refusal:"content-filter"};function V(t){let e=new w(t),n=new N(t,e,"message_stop"),o=new Map,l,a=0,d=()=>{l!==void 0&&(n.usage={inputTokens:l,outputTokens:a})};return{data(p){let s=t.parseData(p);if(!s)return[];let h=f(s.type);if(h===void 0)return t.warn("Anthropic event type must be a string"),[];let c=E(s.index);if(h.startsWith("content_block_")&&c===void 0)return t.damage(`skipped ${h} with invalid index ${JSON.stringify(s.index)}`),[];let u=c??-1;switch(h){case"message_start":{let i=k(k(s.message).usage);return l=x(i.input_tokens),a=x(i.output_tokens),d(),[]}case"content_block_start":{let i=t.object(s.content_block,"Anthropic content_block");if(i.type==="tool_use"){let _=f(i.id)??e.generatedId(`toolu_${u}`),b=e.start(_,f(i.name)??"");return b?(o.set(u,_),b):n.fail(`duplicate tool call id ${_}`)}o.set(u,null);let m=i.type==="text"?f(i.text):void 0;return m?[{type:"text-delta",text:m}]:[]}case"content_block_delta":{let i=t.object(s.delta,"Anthropic block delta");if(!o.has(u))return t.damage(`content_block_delta for block ${u}, which was never started`),[];let m=o.get(u);if(i.type==="text_delta"){let _=f(i.text);return _?[{type:"text-delta",text:_}]:[]}if(i.type==="input_json_delta"&&m){if(typeof i.partial_json!="string"){let _="Anthropic partial_json must be a string";return t.warn(_),n.fail(_)}return e.delta(m,i.partial_json)}return[]}case"content_block_stop":{let i=o.get(u);return o.delete(u),i&&e.close(i),[]}case"message_delta":{let i=f(k(s.delta).stop_reason);i!==void 0&&(n.reason=j(ue,i));let m=k(s.usage);return typeof m.output_tokens=="number"&&(a=m.output_tokens),typeof m.input_tokens=="number"&&(l=m.input_tokens),d(),[]}case"message_stop":return n.complete();case"error":{let i=k(s.error);return n.fail(f(i.message)??f(i.type)??"provider error")}default:return[]}},end:()=>n.eof(),fail:p=>n.fail(p)}}var pe=["SAFETY","RECITATION","BLOCKLIST","PROHIBITED_CONTENT","SPII","IMAGE_SAFETY","IMAGE_PROHIBITED_CONTENT","IMAGE_RECITATION"],me=["MALFORMED_FUNCTION_CALL","UNEXPECTED_TOOL_CALL","TOO_MANY_TOOL_CALLS","MISSING_THOUGHT_SIGNATURE","MALFORMED_RESPONSE"],fe={STOP:"stop",MAX_TOKENS:"length",...Object.fromEntries(pe.map(t=>[t,"content-filter"])),...Object.fromEntries(me.map(t=>[t,"error"]))};function K(t){let e=new w(t),n=new N(t,e,"a finishReason");function o(l){if(l===void 0)return 0;let a=E(l);return a===void 0&&t.warn(`skipped candidate with invalid index ${JSON.stringify(l)}`),a}return{data(l){let a=t.parseData(l);if(!a)return[];if(y(a.error))return n.fail(f(a.error.message)??"provider error");if(y(a.usageMetadata)){let c=a.usageMetadata;n.usage={inputTokens:x(c.promptTokenCount),outputTokens:x(c.candidatesTokenCount)}}f(k(a.promptFeedback).blockReason)!==void 0&&(n.reason="content-filter");let d=[],p=k(D(a.candidates).find(c=>y(c)&&o(c.index)===0));for(let c of D(k(p.content).parts)){if(!y(c)||c.thought===!0)continue;let u=f(c.text);if(u&&d.push({type:"text-delta",text:u}),y(c.functionCall)){let i=c.functionCall;if("partialArgs"in i||"willContinue"in i)return[...d,...n.fail("streamed function call arguments (partialArgs/willContinue) are not supported")];let m=f(i.id)??e.generatedId(`gemini_call_${e.count}`),_=e.start(m,f(i.name)??"");if(!_)return[...d,...n.fail(`duplicate tool call id ${m}`)];d.push(..._),i.args!==void 0&&d.push(...e.delta(m,JSON.stringify(i.args))),e.close(m)}}let s=f(p.finishReason);s!==void 0&&(n.reason=j(fe,s));let h=f(p.finishMessage);return h&&(n.message=`${s??"finish"}: ${h}`),d},fail:l=>n.fail(l),end(){return n.reason===void 0?n.eof():(n.reason==="stop"&&e.count>0&&(n.reason="tool-calls"),n.complete())}}}var he={stop:"stop",length:"length",tool_calls:"tool-calls",function_call:"tool-calls",content_filter:"content-filter"};function Y(t){let e=new w(t),n=new N(t,e,"[DONE]"),o=new Map,l=!1;function a(d,p,s){let h=[],c=o.get(d),u=f(s.name)??"";if(c&&(p!==void 0&&p!==c.id||u.trim()&&c.name&&u!==c.name)){let m="unsupported OpenAI tool identity change (IDs must arrive first; names must be whole)";return t.warn(m),n.fail(m)}if(Object.hasOwn(s,"arguments")&&typeof s.arguments!="string"){let m="OpenAI function.arguments must be a string";return t.warn(m),n.fail(m)}if(c===void 0){c={id:p??e.generatedId(`call_${d}`),name:u.trim()?u:""};let m=e.start(c.id,u);if(!m)return n.fail(`duplicate tool call id ${c.id}`);o.set(d,c),h.push(...m)}else h.push(...e.setName(c.id,u)),u.trim()&&(c.name=u);let i=f(s.arguments);return i!==void 0&&h.push(...e.delta(c.id,i)),h}return{data(d){if(d==="[DONE]")return n.complete();let p=t.parseData(d);if(!p)return[];if(y(p.error))return n.fail(f(p.error.message)??"provider error");let s=[];y(p.usage)&&(n.usage={inputTokens:x(p.usage.prompt_tokens),outputTokens:x(p.usage.completion_tokens)});for(let h of t.array(p.choices,"OpenAI choices")){if(!y(h)){t.damage("OpenAI choice must be an object");continue}let c=E(h.index);if(c===void 0&&t.damage(`skipped choice with invalid index ${JSON.stringify(h.index)}`),c!==0)continue;let u=t.object(h.delta,"OpenAI delta"),i=f(u.content);i&&s.push({type:"text-delta",text:i});let m=f(u.refusal);m&&(l=!0,s.push({type:"text-delta",text:m}));for(let b of t.array(u.tool_calls,"OpenAI delta.tool_calls")){if(!y(b)){t.damage("OpenAI tool call fragment must be an object");continue}if(b.type!==void 0&&b.type!=="function"){let H="unsupported OpenAI tool type (only function tools are supported)";return t.warn(H),[...s,...n.fail(H)]}let W=E(b.index);if(W===void 0)t.damage(`skipped tool call fragment with invalid index ${JSON.stringify(b.index)}`);else if(s.push(...a(String(W),f(b.id),t.object(b.function,"OpenAI tool call function"))),s.at(-1)?.type==="finish")return s}u.function_call!==void 0&&s.push(...a("legacy","function_call",t.object(u.function_call,"OpenAI function_call")));let _=f(h.finish_reason);_!==void 0&&(n.reason=l&&_==="stop"?"content-filter":j(he,_),e.closeAll())}return s},end:()=>n.eof(),fail:d=>n.fail(d)}}var S=class{constructor(){g(this,"partial",[]);g(this,"dataLines",[]);g(this,"event");g(this,"started",!1);g(this,"skipLF",!1)}push(e){if(e==="")return[];this.started||(this.started=!0,e.startsWith("\uFEFF")&&(e=e.slice(1))),this.skipLF&&e.startsWith(`
`)&&(e=e.slice(1)),this.skipLF=e.endsWith("\r");let n=[],o=/\r\n|\r|\n/g,l=0;for(let a=o.exec(e);a!==null;a=o.exec(e))this.partial.push(e.slice(l,a.index)),this.line(this.partial.join(""),n),this.partial=[],l=a.index+a[0].length;return l<e.length&&this.partial.push(e.slice(l)),n}end(){let n=this.partial.join("").split(":",1)[0]==="data"||this.dataLines.length>0;return this.partial=[],this.dataLines=[],this.event=void 0,n}line(e,n){if(e===""){this.dataLines.length>0&&n.push({event:this.event,data:this.dataLines.join(`
`)}),this.dataLines=[],this.event=void 0;return}if(e.startsWith(":"))return;let o=e.indexOf(":"),l=o===-1?e:e.slice(0,o),a=o===-1?"":e.slice(o+1);a.startsWith(" ")&&(a=a.slice(1)),l==="data"?this.dataLines.push(a):l==="event"&&(this.event=a)}};var X={openai:Y,anthropic:V,gemini:K};function $(t,e={}){if(!Object.hasOwn(X,t))throw new TypeError(`unknown provider: ${String(t)}`);let n=X[t],o=new I(e),l=n(o),a=new S,d=!1;function p(s){let h=[];for(let c of s){if(d)break;for(let u of c())if(h.push(u),u.type==="finish"){d=!0;break}}return h}return{push:s=>d?[]:p(a.push(s).map(h=>()=>l.data(h.data,h.event))),end:()=>d?[]:(a.end()&&(o.damagedData=!0,o.warn("discarded an incomplete SSE event at end of input")),p([()=>l.end()])),fail:s=>d?[]:p([()=>l.fail(s)]),get finished(){return d}}}function P(t,e,n){let o=$(t,n);return[...o.push(e),...o.end()]}var Z=`data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"role":"assistant","content":"","refusal":null},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":"\\"Good morning\\""},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":" in Hungarian is "},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":"\\"J\xF3 reggelt\\"."},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"stop"}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[],"usage":{"prompt_tokens":18,"completion_tokens":11,"total_tokens":29}}

data: [DONE]

`;var Q=`data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"call_demo_weather_1","type":"function","function":{"name":"get_weather","arguments":""}}],"refusal":null},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"ci"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ty\\": \\"Bud"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"apest\\", \\"un"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"it\\": \\"cel"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"sius\\"}"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"tool_calls"}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[],"usage":{"prompt_tokens":64,"completion_tokens":19,"total_tokens":83}}

data: [DONE]

`;var ee=`data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"role":"assistant","content":null,"refusal":""},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"refusal":"I'm sorry, I can't "},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"refusal":"help with that."},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"stop"}],"usage":null}

data: [DONE]

`;var te=`data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":""}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"function_call":{"arguments":"{\\"city\\": \\"Buda"}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"function_call":{"arguments":"pest\\"}"}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"function_call"}]}

data: [DONE]

`;var ne=`event: message_start
data: {"type":"message_start","message":{"id":"msg_demo_text","type":"message","role":"assistant","content":[],"model":"claude-haiku-5-5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":17,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: ping
data: {"type":"ping"}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"\\"Good morning\\""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" in Hungarian is "}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"\\"J\xF3 reggelt\\"."}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":12}}

event: message_stop
data: {"type":"message_stop"}

`;var oe=`event: message_start
data: {"type":"message_start","message":{"id":"msg_demo_tool","type":"message","role":"assistant","content":[],"model":"claude-haiku-5-5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":402,"output_tokens":3}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Let me check the weather."}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_demo_weather_1","name":"get_weather","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"city\\": "}}

event: ping
data: {"type":"ping"}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"Budapest\\""}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":", \\"unit\\": \\"cel"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"sius\\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":71}}

event: message_stop
data: {"type":"message_stop"}

`;var ae=`event: message_start
data: {"type":"message_start","message":{"id":"msg_demo_search","type":"message","role":"assistant","content":[],"model":"claude-haiku-5-5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":2140,"output_tokens":3}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srvtoolu_demo_1","name":"web_search","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\": \\"Budapest wea"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"ther today\\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"srvtoolu_demo_1","content":[{"type":"web_search_result","title":"Budapest weather","url":"https://example.com/budapest-weather","encrypted_content":"ZGVtbw==","page_age":null}]}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: content_block_start
data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"It is cloudy in Budapest today."}}

event: content_block_stop
data: {"type":"content_block_stop","index":2}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":45,"server_tool_use":{"web_search_requests":1}}}

event: message_stop
data: {"type":"message_stop"}

`;var se=`data: {"candidates": [{"content": {"parts": [{"text": "\\"Good morning\\" in"}],"role": "model"},"index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 4,"totalTokenCount": 13},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

data: {"candidates": [{"content": {"parts": [{"text": " Hungarian is \\"J\xF3 reggelt\\"."}],"role": "model"},"index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 12,"totalTokenCount": 21},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

data: {"candidates": [{"content": {"parts": [{"text": ""}],"role": "model"},"finishReason": "STOP","index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 12,"totalTokenCount": 21},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

`;var ie=`data: {"candidates": [{"content": {"parts": [{"functionCall": {"name": "get_weather","args": {"city": "Budapest","unit": "celsius"}}}],"role": "model"},"finishReason": "STOP","index": 0}],"usageMetadata": {"promptTokenCount": 58,"candidatesTokenCount": 18,"totalTokenCount": 76},"modelVersion": "gemini-2.5-flash","responseId": "demo-tool-1"}

`;var A={openai:[["Tool call",Q],["Text",Z],["Refusal",ee],["Legacy function call",te]],anthropic:[["Tool call",oe],["Text",ne],["Server tool (filtered)",ae]],gemini:[["Tool call",ie],["Text",se]]},r=t=>document.getElementById(t),v=r("provider"),O=r("sample"),C=r("input"),F=r("output"),re,L=0,U;function R(t="Stopped \xB7 run again to restart",e="ready"){clearTimeout(re),r("run").disabled=!1,r("stop").disabled=!0,r("status").textContent=t,r("status").dataset.state=e}function G(){R("Ready \xB7 run to normalize"),F.textContent="",L=0,U=void 0,r("count").textContent="0 events",r("warnings").hidden=!0,r("warning-text").textContent="",B(0,C.value.length)}function B(t,e){r("progress").textContent=`${t.toLocaleString()} / ${e.toLocaleString()} characters fed`,r("meter").max=e||1,r("meter").value=t}function J(t){if(t.length){F.append(document.createTextNode(t.map(e=>JSON.stringify(e)).join(`
`)+`
`)),L+=t.length;for(let e of t)e.type==="finish"&&(U=e.reason);r("count").textContent=`${L} ${L===1?"event":"events"}`,F.scrollTop=F.scrollHeight}}function q(){G();let t=C.value;if(!t.trim()){r("status").textContent="Paste an SSE stream first";return}r("run").disabled=!0,r("stop").disabled=!1,r("status").textContent="Streaming \xB7 64-character chunks";let e={onWarning(a){r("warnings").hidden=!1,r("warning-text").append(document.createTextNode(a+`
`))}};function n(){let a=U==="error";R(`${a?"Failed":"Complete"} \xB7 ${r("count").textContent}`,a?"error":"complete")}function o(a){R("Could not normalize input","error"),r("warnings").hidden=!1,r("warning-text").append(document.createTextNode(String(a)))}try{let p=function(){try{let s=t.slice(d,d+64);d+=s.length,J(a.push(s)),B(d,t.length),a.finished||d===t.length?(J(a.end()),n()):re=setTimeout(p,25)}catch(s){o(s)}};var l=p;if(!r("animate").checked){J(P(v.value,t,e)),B(t.length,t.length),n();return}let a=$(v.value,e),d=0;p()}catch(a){o(a)}}function le(){C.value=A[v.value][Number(O.value)][1],r("source").textContent="Synthetic fixture",G()}v.addEventListener("change",()=>{O.replaceChildren(...A[v.value].map(([t],e)=>new Option(t,e))),le()});O.addEventListener("change",le);C.addEventListener("input",()=>{G(),r("source").textContent="Custom input"});r("animate").addEventListener("change",()=>R("Ready \xB7 run with the selected playback mode"));r("run").addEventListener("click",q);r("stop").addEventListener("click",()=>R());v.dispatchEvent(new Event("change"));r("animate").checked=!1;q();r("animate").checked=!matchMedia("(prefers-reduced-motion: reduce)").matches;addEventListener("pageshow",()=>{setTimeout(()=>{let t=O.value;O.replaceChildren(...A[v.value].map(([o],l)=>new Option(o,l))),O.value=A[v.value][Number(t)]?t:"0";let e=A[v.value][Number(O.value)][1].replace(/\r\n?/g,`
`);r("source").textContent=C.value===e?"Synthetic fixture":"Custom input";let n=r("animate").checked;r("animate").checked=!1,q(),r("animate").checked=n},0)});})();
