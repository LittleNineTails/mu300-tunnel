'use strict';
'require view';
'require rpc';

/* 服务 > SSH 隧道：设备端只做三件事——看状态、开关、用同步密钥跟服务器对齐。
 * 端口列表在服务器门户里增删，设备不再自己配端口。 */

var callStatus  = rpc.declare({ object: 'mu300tunnel', method: 'status' });
var callLog     = rpc.declare({ object: 'mu300tunnel', method: 'log' });
var callSet     = rpc.declare({ object: 'mu300tunnel', method: 'set',
	params: [ 'server', 'port', 'user', 'forwards', 'sync_url', 'sync_token', 'target_host' ] });
var callOn      = rpc.declare({ object: 'mu300tunnel', method: 'on' });
var callOff     = rpc.declare({ object: 'mu300tunnel', method: 'off' });
var callRestart = rpc.declare({ object: 'mu300tunnel', method: 'restart' });
var callTest    = rpc.declare({ object: 'mu300tunnel', method: 'test' });
var callSync    = rpc.declare({ object: 'mu300tunnel', method: 'sync' });

function el(tag, attrs, kids) { return E(tag, attrs || {}, kids || []); }
function inp(attrs) { return el('input', Object.assign({ 'class': 'cbi-input-text' }, attrs || {})); }
function pill(t, st) { return el('span', { 'style': 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + st }, t); }
var OK = 'background:#e6f4ea;color:#137333', BAD = 'background:#fce8e6;color:#a50e0e', WARN = 'background:#fef7e0;color:#8a6d00';

return view.extend({
	load: function() { return L.resolveDefault(callStatus(), {}); },

	render: function(st) {
		this.st = st || {};
		this.msg = el('div', { 'style': 'margin:10px 0;font-weight:bold;min-height:1.3em' });
		this.sw = pill('--', ''); this.svc = pill('--', ''); this.key = pill('--', '');
		this.fwd = el('div', { 'style': 'font-size:13px' }, '');
		this.log = el('pre', { 'style': 'white-space:pre-wrap;max-height:220px;overflow:auto;font-size:12px' }, '');
		this.syncUrl = inp({ 'type': 'text', 'placeholder': 'https://<服务器地址>:9443', 'value': this.st.sync_url || '' });
		this.syncToken = inp({ 'type': 'password', 'placeholder': this.st.sync_token_set ? '已设置，留空不改' : '门户首页里的同步密钥' });
		this.targetHost = inp({ 'type': 'text', 'placeholder': '127.0.0.1', 'value': this.st.target_host || '127.0.0.1' });

		var self = this;
		var statusRow = el('div', { 'style': 'display:flex;gap:20px;flex-wrap:wrap;margin-bottom:12px' }, [
			el('div', {}, [ el('div', { 'style': 'opacity:.6;font-size:12px' }, '开关'), this.sw ]),
			el('div', {}, [ el('div', { 'style': 'opacity:.6;font-size:12px' }, '服务'), this.svc ]),
			el('div', {}, [ el('div', { 'style': 'opacity:.6;font-size:12px' }, '密钥'), this.key ])
		]);
		var buttons = el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [
			this.btn('启用', 'cbi-button-apply', function() { return self.act(callOn(), '已启用'); }),
			this.btn('停用', 'cbi-button-reset', function() { return self.act(callOff(), '已停用'); }),
			this.btn('重启', 'cbi-button', function() { return self.act(callRestart(), '已重启'); }),
			this.btn('测试连接', 'cbi-button', function() { return self.test(); })
		]);

		var syncCard = el('div', { 'class': 'cbi-section' }, [
			el('h3', { 'style': 'margin:0 0 8px' }, '同步密钥'),
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'填门户首页给的同步地址和密钥。同步后服务器会准备好 SSH 账号和公钥，并把端口列表下发下来。'),
			el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [ this.syncUrl, this.syncToken ]),
			el('div', { 'style': 'margin-top:8px;display:flex;gap:8px;align-items:center' }, [
				el('span', { 'style': 'opacity:.6;font-size:12px' }, '设备内目标地址'),
				this.targetHost
			]),
			el('div', { 'style': 'margin-top:10px' }, [
				this.btn('保存并同步', 'cbi-button-apply', function() { return self.saveAndSync(); })
			])
		]);

		var fwdCard = el('div', { 'class': 'cbi-section' }, [
			el('h3', { 'style': 'margin:0 0 8px' }, '服务器下发的端口'),
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'端口在服务器门户里增删，这里只显示结果；同步一次就会更新。'),
			this.fwd
		]);

		var adv = el('details', {}, [
			el('summary', { 'style': 'cursor:pointer' }, '日志'),
			el('div', { 'style': 'margin-top:8px' }, [
				(function() { var b = el('button', { 'class': 'cbi-button' }, '刷新'); b.addEventListener('click', function(ev) { ev.preventDefault(); self.showLog(); }); return b; })(),
				this.log
			])
		]);

		this.update(this.st);
		this.showLog();
		return el('div', {}, [
			el('h2', {}, 'SSH 隧道'),
			el('div', { 'class': 'cbi-section' }, [ statusRow, buttons, this.msg ]),
			syncCard, fwdCard, adv
		]);
	},

	btn: function(label, cls, fn) {
		var b = el('button', { 'class': 'cbi-button ' + cls }, label);
		b.addEventListener('click', function(ev) {
			ev.preventDefault();
			if (b.disabled) return;
			b.disabled = true;
			Promise.resolve(fn()).then(function() { b.disabled = false; }, function() { b.disabled = false; });
		});
		return b;
	},

	saveAndSync: function() {
		if (!this.syncUrl.value.trim()) { this.note('先填同步地址（门户首页里有）', true); return Promise.resolve(); }
		var self = this;
		this.note('同步中…');
		return callSet(this.st.server || '', String(this.st.port || 22), this.st.user || '',
			this.st.forwards || [], this.syncUrl.value.trim(), this.syncToken.value.trim(),
			this.targetHost.value.trim()).then(function(st) {
			if (st && st.error) { self.note('保存失败：' + st.error, true); return; }
			self.update(st || {});
			return callSync().then(function(r) {
				if (r && r.error) { self.note('同步失败：' + r.error, true); return; }
				self.note('已同步：端口列表已更新');
			}, function() { self.note('同步请求失败（检查同步地址/密钥）', true); });
		}, function() { self.note('请求失败', true); });
	},

	act: function(promise, okText) {
		var self = this;
		return promise.then(function(st) {
			if (st && st.error) { self.note('失败：' + st.error, true); return; }
			self.update(st || {});
			self.note(okText);
		}, function() { self.note('请求失败，管理连接可能断了', true); });
	},

	test: function() {
		var self = this;
		return callTest().then(function(r) {
			self.note((r && r.ok) ? '连接成功：认证和每条转发都被接受' : '连接失败：看“日志”', !(r && r.ok));
		}, function() { self.note('请求失败', true); });
	},

	showLog: function() {
		var self = this;
		return callLog().then(function(r) {
			self.log.textContent = (r && r.log) ? String(r.log).replace(/\\n/g, '\n') : '（没有日志）';
		}, function() { self.log.textContent = '（读不到日志）'; });
	},

	update: function(st) {
		this.st = st;
		this.sw.textContent = st.enabled ? '开' : '关';
		this.sw.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + (st.enabled ? OK : BAD);
		this.svc.textContent = st.service === 'active' ? '运行中' : '未运行';
		this.svc.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + (st.service === 'active' ? OK : WARN);
		this.key.textContent = st.identity_exists ? '已生成' : '未生成';
		this.key.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;background:#e8f0fe;color:#1a56db';
		if (document.activeElement !== this.syncUrl) this.syncUrl.value = st.sync_url || '';
		if (document.activeElement !== this.targetHost) this.targetHost.value = st.target_host || '127.0.0.1';
		var list = st.forwards || [];
		this.fwd.textContent = list.length ? list.join('    ') : '（还没有端口，去服务器门户添加）';
	},

	note: function(t, bad) {
		this.msg.textContent = t;
		this.msg.style.color = bad ? '#f28b82' : '#8ab4f8';
	},

	handleSaveApply: null, handleSave: null, handleReset: null
});
