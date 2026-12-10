"use strict";(()=>{var se=Object.defineProperty;var ie=(t,e,n)=>e in t?se(t,e,{enumerable:!0,configurable:!0,writable:!0,value:n}):t[e]=n;var f=(t,e,n)=>ie(t,typeof e!="symbol"?e+"":e,n);var O=class extends Error{constructor(){super(...arguments);f(this,"name","NormalizeError")}};var _=t=>typeof t=="object"&&t!==null&&!Array.isArray(t),y=t=>_(t)?t:{},N=t=>Array.isArray(t)?t:[],p=t=>typeof t=="string"?t:void 0,k=t=>typeof t=="number"&&Number.isFinite(t)?t:0,v=t=>typeof t=="number"&&Number.isInteger(t)&&t>=0?t:void 0;function w(t,e){return Object.hasOwn(t,e)?t[e]:"other"}var re=new Set(["stop","tool-calls"]),z=t=>JSON.stringify(t.length>80?`${t.slice(0,80)}...`:t),C=class{constructor(e){f(this,"options",e)}warn(e){if(this.options.strict)throw new O(e);this.options.onWarning?.(e)}parseData(e){let n;try{n=JSON.parse(e)}catch{this.warn(`malformed JSON chunk: ${z(e)}`);return}if(_(n))return n;this.warn(`chunk is not a JSON object: ${z(e)}`)}},x=class{constructor(e){f(this,"ctx",e);f(this,"open",new Map);f(this,"closed",new Map);f(this,"count",0)}start(e,n){return this.open.set(e,""),this.count++,[{type:"tool-call-start",id:e,name:n}]}delta(e,n){let o=this.open.get(e);return o===void 0?(this.ctx.warn(`argument fragment for unknown tool call ${e}`),[]):n===""?[]:(this.open.set(e,o+n),[{type:"tool-call-delta",id:e,argsDelta:n}])}close(e){let n=this.open.get(e);n!==void 0&&(this.open.delete(e),this.closed.set(e,n))}closeAll(){for(let e of[...this.open.keys()])this.close(e)}settle(e){if(!re.has(e))return this.abandon(),[];let n=[...this.closed].map(([o,l])=>this.report(o,l));return this.closed.clear(),n}abandon(){let e=this.open.size+this.closed.size;return this.open.clear(),this.closed.clear(),e}report(e,n){if(n==="")return{type:"tool-call-end",id:e,args:{}};let o;try{o=JSON.parse(n)}catch{return this.ctx.warn(`tool call ${e} arguments are not valid JSON: ${z(n)}`),{type:"tool-call-end",id:e,args:null}}return _(o)?{type:"tool-call-end",id:e,args:o}:(this.ctx.warn(`tool call ${e} arguments are not a JSON object: ${z(n)}`),{type:"tool-call-end",id:e,args:null})}},b=class{constructor(e,n,o){f(this,"ctx",e);f(this,"tools",n);f(this,"marker",o);f(this,"done",!1);f(this,"reason");f(this,"usage");f(this,"message")}complete(){return this.reason===void 0?this.abort(`${this.marker} arrived without a stop reason`,!0):this.tools.abandon()>0?this.abort(`${this.marker} arrived with an unclosed tool call`,!0):this.reason!=="error"?this.emit(this.reason,void 0):this.emit("error",this.message??"the provider's finish reason indicates an error")}eof(){return this.done?[]:this.abort(`stream ended before ${this.marker}`,!0)}fail(e){return this.abort(e,!1)}abort(e,n){return this.done?[]:(n&&this.ctx.warn(e),this.tools.abandon(),this.emit("error",e))}emit(e,n){if(this.done)return[];this.done=!0;let o={type:"finish",reason:e};return this.usage&&(o.usage=this.usage),n!==void 0&&(o.error=n),[o]}};var le={end_turn:"stop",stop_sequence:"stop",max_tokens:"length",model_context_window_exceeded:"length",tool_use:"tool-calls",refusal:"content-filter"};function U(t){let e=new x(t),n=new b(t,e,"message_stop"),o=new Map,l,a=0,c=()=>{l!==void 0&&(n.usage={inputTokens:l,outputTokens:a})};return{data(u){let s=t.parseData(u);if(!s)return[];let m=v(s.index);if(String(s.type).startsWith("content_block_")&&m===void 0)return t.warn(`skipped ${String(s.type)} with invalid index ${JSON.stringify(s.index)}`),[];let r=m??-1;switch(s.type){case"message_start":{let i=y(y(s.message).usage);return l=k(i.input_tokens),a=k(i.output_tokens),c(),[]}case"content_block_start":{let i=y(s.content_block);if(i.type==="tool_use"){let g=p(i.id)??`toolu_${r}`;return o.set(r,g),e.start(g,p(i.name)??"")}o.set(r,null);let h=i.type==="text"?p(i.text):void 0;return h?[{type:"text-delta",text:h}]:[]}case"content_block_delta":{let i=y(s.delta);if(!o.has(r))return t.warn(`content_block_delta for block ${r}, which was never started`),[];let h=o.get(r);if(i.type==="text_delta"){let g=p(i.text);return g?[{type:"text-delta",text:g}]:[]}return i.type==="input_json_delta"&&h?e.delta(h,p(i.partial_json)??""):[]}case"content_block_stop":{let i=o.get(r);return o.delete(r),i&&e.close(i),[]}case"message_delta":{let i=p(y(s.delta).stop_reason),h=i===void 0?[]:e.settle(n.reason=w(le,i)),g=y(s.usage);return typeof g.output_tokens=="number"&&(a=g.output_tokens),typeof g.input_tokens=="number"&&(l=g.input_tokens),c(),h}case"message_stop":return n.complete();case"error":{let i=y(s.error);return n.fail(p(i.message)??p(i.type)??"provider error")}default:return[]}},end:()=>n.eof(),fail:u=>n.fail(u)}}var ce=["SAFETY","RECITATION","BLOCKLIST","PROHIBITED_CONTENT","SPII","IMAGE_SAFETY","IMAGE_PROHIBITED_CONTENT","IMAGE_RECITATION"],de=["MALFORMED_FUNCTION_CALL","UNEXPECTED_TOOL_CALL","TOO_MANY_TOOL_CALLS","MISSING_THOUGHT_SIGNATURE","MALFORMED_RESPONSE"],ue={STOP:"stop",MAX_TOKENS:"length",...Object.fromEntries(ce.map(t=>[t,"content-filter"])),...Object.fromEntries(de.map(t=>[t,"error"]))};function G(t){let e=new x(t),n=new b(t,e,"a finishReason");function o(l){if(l===void 0)return 0;let a=v(l);return a===void 0&&t.warn(`skipped candidate with invalid index ${JSON.stringify(l)}`),a}return{data(l){let a=t.parseData(l);if(!a)return[];if(_(a.error))return n.fail(p(a.error.message)??"provider error");if(_(a.usageMetadata)){let r=a.usageMetadata;n.usage={inputTokens:k(r.promptTokenCount),outputTokens:k(r.candidatesTokenCount)}}p(y(a.promptFeedback).blockReason)!==void 0&&(n.reason="content-filter");let c=[],u=y(N(a.candidates).find(r=>_(r)&&o(r.index)===0));for(let r of N(y(u.content).parts)){if(!_(r))continue;let i=p(r.text);if(i&&r.thought!==!0&&c.push({type:"text-delta",text:i}),_(r.functionCall)){let h=r.functionCall;if("partialArgs"in h||"willContinue"in h)return[...c,...n.fail("streamed function call arguments (partialArgs/willContinue) are not supported")];let g=p(h.id)??`gemini_call_${e.count}`;c.push(...e.start(g,p(h.name)??"")),h.args!==void 0&&c.push(...e.delta(g,JSON.stringify(h.args))),e.close(g)}}let s=p(u.finishReason);s!==void 0&&(n.reason=w(ue,s));let m=p(u.finishMessage);return m&&(n.message=`${s??"finish"}: ${m}`),c},fail:l=>n.fail(l),end(){return n.reason===void 0?n.eof():(n.reason==="stop"&&e.count>0&&(n.reason="tool-calls"),[...e.settle(n.reason),...n.complete()])}}}var pe={stop:"stop",length:"length",tool_calls:"tool-calls",function_call:"tool-calls",content_filter:"content-filter"};function q(t){let e=new x(t),n=new b(t,e,"[DONE]"),o=new Map,l=!1;function a(c,u,s){let m=[],r=o.get(c);r===void 0&&(r=u??`call_${c}`,o.set(c,r),m.push(...e.start(r,p(s.name)??"")));let i=p(s.arguments);return i!==void 0&&m.push(...e.delta(r,i)),m}return{data(c){if(c==="[DONE]")return n.complete();let u=t.parseData(c);if(!u)return[];if(_(u.error))return n.fail(p(u.error.message)??"provider error");let s=[];_(u.usage)&&(n.usage={inputTokens:k(u.usage.prompt_tokens),outputTokens:k(u.usage.completion_tokens)});for(let m of N(u.choices)){if(!_(m))continue;let r=v(m.index);if(r===void 0&&t.warn(`skipped choice with invalid index ${JSON.stringify(m.index)}`),r!==0)continue;let i=y(m.delta),h=p(i.content);h&&s.push({type:"text-delta",text:h});let g=p(i.refusal);g&&(l=!0,s.push({type:"text-delta",text:g}));for(let T of N(i.tool_calls)){if(!_(T))continue;let B=v(T.index);B===void 0?t.warn(`skipped tool call fragment with invalid index ${JSON.stringify(T.index)}`):s.push(...a(String(B),p(T.id),y(T.function)))}_(i.function_call)&&s.push(...a("legacy","function_call",i.function_call));let F=p(m.finish_reason);F!==void 0&&(n.reason=l&&F==="stop"?"content-filter":w(pe,F),e.closeAll(),s.push(...e.settle(n.reason)))}return s},end:()=>n.eof(),fail:c=>n.fail(c)}}var S=class{constructor(){f(this,"partial",[]);f(this,"dataLines",[]);f(this,"event");f(this,"started",!1);f(this,"skipLF",!1)}push(e){if(e==="")return[];this.started||(this.started=!0,e.startsWith("\uFEFF")&&(e=e.slice(1))),this.skipLF&&e.startsWith(`
`)&&(e=e.slice(1)),this.skipLF=e.endsWith("\r");let n=[],o=/\r\n|\r|\n/g,l=0;for(let a=o.exec(e);a!==null;a=o.exec(e))this.partial.push(e.slice(l,a.index)),this.line(this.partial.join(""),n),this.partial=[],l=a.index+a[0].length;return l<e.length&&this.partial.push(e.slice(l)),n}end(){let e=this.partial.length>0||this.dataLines.length>0;return this.partial=[],this.dataLines=[],this.event=void 0,e}line(e,n){if(e===""){this.dataLines.length>0&&n.push({event:this.event,data:this.dataLines.join(`
`)}),this.dataLines=[],this.event=void 0;return}if(e.startsWith(":"))return;let o=e.indexOf(":"),l=o===-1?e:e.slice(0,o),a=o===-1?"":e.slice(o+1);a.startsWith(" ")&&(a=a.slice(1)),l==="data"?this.dataLines.push(a):l==="event"&&(this.event=a)}};var me={openai:q,anthropic:U,gemini:G};function R(t,e={}){let n=me[t];if(!n)throw new TypeError(`unknown provider: ${String(t)}`);let o=new C(e),l=n(o),a=new S,c=!1;function u(s){let m=[];for(let r of s){if(c)break;for(let i of r())if(m.push(i),i.type==="finish"){c=!0;break}}return m}return{push:s=>c?[]:u(a.push(s).map(m=>()=>l.data(m.data,m.event))),end:()=>c?[]:(a.end()&&o.warn("discarded an incomplete SSE event at end of input"),u([()=>l.end()])),fail:s=>c?[]:u([()=>l.fail(s)]),get finished(){return c}}}function M(t,e,n){let o=R(t,n);return[...o.push(e),...o.end()]}var W=`data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"role":"assistant","content":"","refusal":null},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":"\\"Good morning\\""},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":" in Hungarian is "},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"content":"\\"J\xF3 reggelt\\"."},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"stop"}],"usage":null}

data: {"id":"chatcmpl-demo-text","object":"chat.completion.chunk","created":1765324800,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[],"usage":{"prompt_tokens":18,"completion_tokens":11,"total_tokens":29}}

data: [DONE]

`;var H=`data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"call_demo_weather_1","type":"function","function":{"name":"get_weather","arguments":""}}],"refusal":null},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"ci"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ty\\": \\"Bud"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"apest\\", \\"un"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"it\\": \\"cel"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"sius\\"}"}}]},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"tool_calls"}],"usage":null}

data: {"id":"chatcmpl-demo-tool","object":"chat.completion.chunk","created":1765324801,"model":"gpt-4.1-mini","system_fingerprint":null,"choices":[],"usage":{"prompt_tokens":64,"completion_tokens":19,"total_tokens":83}}

data: [DONE]

`;var V=`data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"role":"assistant","content":null,"refusal":""},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"refusal":"I'm sorry, I can't "},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"refusal":"help with that."},"logprobs":null,"finish_reason":null}],"usage":null}

data: {"id":"chatcmpl-demo-refusal","object":"chat.completion.chunk","created":1765324802,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"stop"}],"usage":null}

data: [DONE]

`;var K=`data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"role":"assistant","content":null,"function_call":{"name":"get_weather","arguments":""}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"function_call":{"arguments":"{\\"city\\": \\"Buda"}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{"function_call":{"arguments":"pest\\"}"}},"logprobs":null,"finish_reason":null}]}

data: {"id":"chatcmpl-demo-legacy","object":"chat.completion.chunk","created":1765324803,"model":"gpt-4.1-mini","choices":[{"index":0,"delta":{},"logprobs":null,"finish_reason":"function_call"}]}

data: [DONE]

`;var Y=`event: message_start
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

`;var X=`event: message_start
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

`;var Z=`event: message_start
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

`;var Q=`data: {"candidates": [{"content": {"parts": [{"text": "\\"Good morning\\" in"}],"role": "model"},"index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 4,"totalTokenCount": 13},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

data: {"candidates": [{"content": {"parts": [{"text": " Hungarian is \\"J\xF3 reggelt\\"."}],"role": "model"},"index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 12,"totalTokenCount": 21},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

data: {"candidates": [{"content": {"parts": [{"text": ""}],"role": "model"},"finishReason": "STOP","index": 0}],"usageMetadata": {"promptTokenCount": 9,"candidatesTokenCount": 12,"totalTokenCount": 21},"modelVersion": "gemini-2.5-flash","responseId": "demo-text-1"}

`;var ee=`data: {"candidates": [{"content": {"parts": [{"functionCall": {"name": "get_weather","args": {"city": "Budapest","unit": "celsius"}}}],"role": "model"},"finishReason": "STOP","index": 0}],"usageMetadata": {"promptTokenCount": 58,"candidatesTokenCount": 18,"totalTokenCount": 76},"modelVersion": "gemini-2.5-flash","responseId": "demo-tool-1"}

`;var te={openai:[["Tool call",H],["Text",W],["Refusal",V],["Legacy function call",K]],anthropic:[["Tool call",X],["Text",Y],["Server tool (filtered)",Z]],gemini:[["Tool call",ee],["Text",Q]]},d=t=>document.getElementById(t),E=d("provider"),D=d("sample"),L=d("input"),A=d("output"),ne,I=0;function j(t="Stopped \xB7 run again to restart"){clearTimeout(ne),d("run").disabled=!1,d("stop").disabled=!0,d("status").textContent=t}function J(){j("Ready \xB7 run to normalize"),A.textContent="",I=0,d("count").textContent="0 events",d("warnings").hidden=!0,d("warning-text").textContent="",P(0,L.value.length)}function P(t,e){d("progress").textContent=`${t.toLocaleString()} / ${e.toLocaleString()} characters fed`,d("meter").max=e||1,d("meter").value=t}function $(t){t.length&&(A.append(document.createTextNode(t.map(e=>JSON.stringify(e)).join(`
`)+`
`)),I+=t.length,d("count").textContent=`${I} events`,A.scrollTop=A.scrollHeight)}function oe(){J();let t=L.value;if(!t.trim()){d("status").textContent="Paste an SSE stream first";return}d("run").disabled=!0,d("stop").disabled=!1,d("status").textContent="Streaming \xB7 64-character chunks";let e={onWarning(a){d("warnings").hidden=!1,d("warning-text").append(document.createTextNode(a+`
`))}};function n(){j("Complete \xB7 "+I+" events")}function o(a){j("Could not normalize input"),d("warnings").hidden=!1,d("warning-text").append(document.createTextNode(String(a)))}try{let u=function(){try{let s=t.slice(c,c+64);c+=s.length,$(a.push(s)),P(c,t.length),a.finished||c===t.length?($(a.end()),n()):ne=setTimeout(u,25)}catch(s){o(s)}};var l=u;if(!d("animate").checked){$(M(E.value,t,e)),P(t.length,t.length),n();return}let a=R(E.value,e),c=0;u()}catch(a){o(a)}}function ae(){L.value=te[E.value][Number(D.value)][1],d("source").textContent="Synthetic fixture",J()}E.addEventListener("change",()=>{D.replaceChildren(...te[E.value].map(([t],e)=>new Option(t,e))),ae()});D.addEventListener("change",ae);L.addEventListener("input",()=>{J(),d("source").textContent="Custom input"});d("animate").addEventListener("change",()=>j("Ready \xB7 run with the selected playback mode"));d("run").addEventListener("click",oe);d("stop").addEventListener("click",()=>j());E.dispatchEvent(new Event("change"));d("animate").checked=!1;oe();d("animate").checked=!matchMedia("(prefers-reduced-motion: reduce)").matches;})();
