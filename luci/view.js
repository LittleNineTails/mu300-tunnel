'use strict';
'require view';
'require rpc';

/* 服务 > SSH 隧道：设备端只填“同步地址 + 同步密钥 + 设备端口”。
 * 服务器地址、SSH 账号和公钥都由门户在同步时下发/安装，设备上不需要再维护一套账号。 */

var callStatus  = rpc.declare({ object: 'mu300tunnel', method: 'status' });
var callLog     = rpc.declare({ object: 'mu300tunnel', method: 'log' });
var callSet     = rpc.declare({ object: 'mu300tunnel', method: 'set',
	params: [ 'server', 'port', 'user', 'forwards', 'sync_url', 'sync_token' ] });
var callOn      = rpc.declare({ object: 'mu300tunnel', method: 'on' });
var callOff     = rpc.declare({ object: 'mu300tunnel', method: 'off' });
var callRestart = rpc.declare({ object: 'mu300tunnel', method: 'restart' });
var callTest    = rpc.declare({ object: 'mu300tunnel', method: 'test' });
var callSync    = rpc.declare({ object: 'mu300tunnel', method: 'sync' });

function el(tag, attrs, kids) { return E(tag, attrs || {}, kids || []); }
function inp(attrs) { return el('input', Object.assign({ 'class': 'cbi-input-text' }, attrs || {})); }
function card(title, kids) { return el('div', { 'class': 'cbi-section' }, [ el('h3', { 'style': 'margin:0 0 8px' }, title) ].concat(kids)); }
function pill(t, st) { return el('span', { 'style': 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + st }, t); }
var OK = 'background:#e6f4ea;color:#137333', BAD = 'background:#fce8e6;color:#a50e0e', WARN = 'background:#fef7e0;color:#8a6d00';

return view.extend({
	load: function() { return L.resolveDefault(callStatus(), {}); },

	render: function(st) {
		this.st = st || {};
		this.msg = el('div', { 'style': 'margin:10px 0;font-weight:bold;min-height:1.3em' });
		this.sw = pill('--', ''); this.svc = pill('--', ''); this.key = pill('--', '');
		this.log = el('pre', { 'style': 'white-space:pre-wrap;max-height:220px;overflow:auto;font-size:12px' }, '');
		this.rows = []; this.rowBox = el('div', {});
		this.syncUrl = inp({ 'type': 'text', 'placeholder': 'https://<服务器地址>:9443', 'value': this.st.sync_url || '' });
		this.syncToken = inp({ 'type': 'password', 'placeholder': this.st.sync_token_set ? '已设置，留空不改' : '门户首页里的同步密钥' });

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

		var addBtn = el('button', { 'class': 'cbi-button' }, '＋ 添加');
		addBtn.addEventListener('click', function(ev) { ev.preventDefault(); self.addRow(''); });

		var syncCard = card('同步到服务器门户', [
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'地址和密钥在门户首页“设备同步”里。保存并同步后，门户会自动准备 SSH 账号和公钥，并把连接信息写回设备。'),
			el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [ this.syncUrl, this.syncToken ]),
			el('div', { 'style': 'margin-top:10px' }, [
				this.btn('保存并同步', 'cbi-button-apply', function() { return self.saveAndSync(); })
			])
		]);

		var fwdCard = card('设备端口', [
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'填 MU300 上服务的端口（DSH 是 3080）。服务器内部会自动安排，不用管；浏览器里只用到 9443。'),
			this.rowBox,
			el('div', { 'style': 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' }, [
				addBtn, this.btn('保存端口', 'cbi-button-apply', function() { return self.save(); })
			])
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

	makeRow: function(spec) {
		var self = this;
		var p = String(spec || '').split(':');
		var local = inp({ 'type': 'number', 'min': '1', 'max': '65535', 'placeholder': '设备端口', 'style': 'width:8em', 'value': p[1] || p[0] || '' });
		var name = inp({ 'type': 'text', 'placeholder': '名字（可选）', 'style': 'width:9em', 'value': p[2] || '' });
		var row = { local: local, name: name, remoteFixed: (p[1] && String(p[0]) !== String(10000 + (+p[1]))) ? p[0] : '' };
		var del = el('button', { 'class': 'cbi-button cbi-button-remove' }, '删除');
		del.addEventListener('click', function(ev) {
			ev.preventDefault();
			var i = self.rows.indexOf(row);
			if (i >= 0) self.rows.splice(i, 1);
			if (row.el.parentNode) row.el.parentNode.removeChild(row.el);
		});
		row.el = el('div', { 'style': 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, [ local, name, del ]);
		return row;
	},

	addRow: function(spec) {
		var row = this.makeRow(spec);
		this.rows.push(row);
		this.rowBox.appendChild(row.el);
	},

	fillRows: function(list) {
		this.rowBox.textContent = '';
		this.rows = [];
		(list || []).forEach(function(f) { this.addRow(f); }, this);
		if (!this.rows.length) this.addRow('');
	},

	collect: function() {
		var out = [];
		this.rows.forEach(function(row) {
			var l = String(row.local.value).trim(), n = String(row.name.value).trim();
			if (!l && !n) return;
			if (!/^[0-9]+$/.test(l) || +l < 1 || +l > 65535) throw '设备端口要填 1-65535 的数字';
			if (n && !/^[A-Za-z0-9._-]{1,24}$/.test(n)) throw '名字只能用字母、数字、. _ -';
			var auto = (10000 + (+l) <= 65535) ? (10000 + (+l)) : (+l);
			out.push((row.remoteFixed || auto) + ':' + l + (n ? ':' + n : ''));
		});
		if (!out.length) throw '至少填一个设备端口（DSH 是 3080）';
		return out;
	},

	save: function() {
		var list;
		try { list = this.collect(); } catch (e) { this.note(String(e), true); return Promise.resolve(); }
		return this.act(callSet(this.st.server || '', String(this.st.port || 22), this.st.user || '',
			list, this.syncUrl.value.trim(), ''), '端口已保存');
	},

	saveAndSync: function() {
		var list;
		try { list = this.collect(); } catch (e) { this.note(String(e), true); return Promise.resolve(); }
		if (!this.syncUrl.value.trim()) { this.note('先填同步地址（门户首页里有）', true); return Promise.resolve(); }
		var self = this;
		this.note('保存并同步中…');
		return callSet(this.st.server || '', String(this.st.port || 22), this.st.user || '',
			list, this.syncUrl.value.trim(), this.syncToken.value.trim()).then(function(st) {
			if (st && st.error) { self.note('保存失败：' + st.error, true); return; }
			self.update(st || {});
			return callSync().then(function(r) {
				if (r && r.error) { self.note('同步失败：' + r.error, true); return; }
				self.note('已同步：门户已配好账号和公钥');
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
		this.fillRows(st.forwards || []);
	},

	note: function(t, bad) {
		this.msg.textContent = t;
		this.msg.style.color = bad ? '#f28b82' : '#8ab4f8';
	},

	handleSaveApply: null, handleSave: null, handleReset: null
});
