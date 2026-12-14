'use strict';
'require view';
'require rpc';

/* 服务 > SSH 隧道：三段式——状态、连接、转发，同步放在下面。 */

var callStatus  = rpc.declare({ object: 'mu300tunnel', method: 'status' });
var callLog     = rpc.declare({ object: 'mu300tunnel', method: 'log' });
var callSet     = rpc.declare({ object: 'mu300tunnel', method: 'set',
	params: [ 'server', 'port', 'user', 'forwards', 'sync_url', 'sync_token' ] });
var callOn      = rpc.declare({ object: 'mu300tunnel', method: 'on' });
var callOff     = rpc.declare({ object: 'mu300tunnel', method: 'off' });
var callRestart = rpc.declare({ object: 'mu300tunnel', method: 'restart' });
var callTest    = rpc.declare({ object: 'mu300tunnel', method: 'test' });
var callKeygen  = rpc.declare({ object: 'mu300tunnel', method: 'keygen' });
var callSync    = rpc.declare({ object: 'mu300tunnel', method: 'sync' });

function el(tag, attrs, kids) { return E(tag, attrs || {}, kids || []); }
function inp(attrs) { return el('input', Object.assign({ 'class': 'cbi-input-text' }, attrs || {})); }
function card(title, kids) { return el('div', { 'class': 'cbi-section' }, [ el('h3', { 'style': 'margin:0 0 8px' }, title) ].concat(kids)); }
function pill(t, st) {
	return el('span', { 'style': 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + st }, t);
}
var OK = 'background:#e6f4ea;color:#137333', BAD = 'background:#fce8e6;color:#a50e0e', WARN = 'background:#fef7e0;color:#8a6d00';

return view.extend({
	load: function() { return L.resolveDefault(callStatus(), {}); },

	render: function(st) {
		this.st = st || {};
		this.msg = el('div', { 'style': 'margin:10px 0;font-weight:bold;min-height:1.3em' });
		this.sw = pill('--', ''); this.svc = pill('--', ''); this.key = pill('--', '');
		this.pub = el('pre', { 'style': 'white-space:pre-wrap;word-break:break-all;font-size:12px' }, '');
		this.log = el('pre', { 'style': 'white-space:pre-wrap;max-height:220px;overflow:auto;font-size:12px' }, '');
		this.rows = []; this.rowBox = el('div', {});

		this.server = inp({ 'type': 'text', 'placeholder': '服务器地址，例如 <服务器地址>', 'value': this.st.server || '' });
		this.port = inp({ 'type': 'number', 'min': '1', 'max': '65535', 'value': this.st.port || 22, 'style': 'width:6em' });
		this.user = inp({ 'type': 'text', 'placeholder': '账号', 'value': this.st.user || 'root', 'style': 'width:10em' });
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

		var connCard = card('连接', [
			el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [ this.server, this.port, this.user ]),
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-top:6px' },
				'填好下面的“同步”并同步一次，这里会自动填上门户管理的账号；一般不需要手改。'),
			el('div', { 'style': 'margin-top:10px' }, [
				this.btn('保存连接', 'cbi-button-apply', function() { return self.save('conn'); })
			])
		]);

		var fwdCard = card('转发', [
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'设备端口 = MU300 上服务的端口；服务器端口留空就用同一个数字。'),
			this.rowBox,
			el('div', { 'style': 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' }, [
				addBtn, this.btn('保存转发', 'cbi-button-apply', function() { return self.save('fwd'); })
			])
		]);

		var syncCard = card('同步到服务器门户', [
			el('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' },
				'门户里会按设备端口生成 /3443/ 这样的入口。同步地址和密钥在门户首页“设备同步”里。'),
			el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [ this.syncUrl, this.syncToken ]),
			el('div', { 'style': 'margin-top:10px' }, [
				this.btn('保存并同步', 'cbi-button-apply', function() { return self.saveAndSync(); })
			])
		]);

		var adv = el('details', {}, [
			el('summary', { 'style': 'cursor:pointer' }, '公钥与日志'),
			el('div', { 'style': 'margin-top:10px' }, [
				el('div', { 'style': 'opacity:.6;font-size:12px' }, '公钥（服务器 authorized_keys 里要有它）'),
				this.pub,
				el('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin:8px 0' }, [
					this.btn('生成密钥', 'cbi-button', function() { return self.act(callKeygen(), '已生成'); }),
					this.btn('刷新日志', 'cbi-button', function() { return self.showLog(); })
				]),
				this.log
			])
		]);

		this.update(this.st);
		this.showLog();
		return el('div', {}, [
			el('h2', {}, 'SSH 隧道'),
			el('div', { 'class': 'cbi-section' }, [ statusRow, buttons, this.msg ]),
			connCard, fwdCard, syncCard, adv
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
		var remote = inp({ 'type': 'number', 'min': '1', 'max': '65535', 'placeholder': '服务器端口（可留空）', 'style': 'width:12em',
			'value': (p[1] && p[0] !== p[1]) ? p[0] : '' });
		var name = inp({ 'type': 'text', 'placeholder': '名字（可选）', 'style': 'width:9em', 'value': p[2] || '' });
		var row = { local: local, remote: remote, name: name };
		var del = el('button', { 'class': 'cbi-button cbi-button-remove' }, '删除');
		del.addEventListener('click', function(ev) {
			ev.preventDefault();
			var i = self.rows.indexOf(row);
			if (i >= 0) self.rows.splice(i, 1);
			if (row.el.parentNode) row.el.parentNode.removeChild(row.el);
		});
		row.el = el('div', { 'style': 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, [ local, remote, name, del ]);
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
			var l = String(row.local.value).trim(), r = String(row.remote.value).trim(), n = String(row.name.value).trim();
			if (!l && !r && !n) return;
			if (!/^[0-9]+$/.test(l) || +l < 1 || +l > 65535) throw '设备端口要填 1-65535 的数字';
			if (r && (!/^[0-9]+$/.test(r) || +r < 1 || +r > 65535)) throw '服务器端口要填 1-65535 的数字（或留空）';
			if (n && !/^[A-Za-z0-9._-]{1,24}$/.test(n)) throw '名字只能用字母、数字、. _ -';
			out.push((r || l) + ':' + l + (n ? ':' + n : ''));
		});
		if (!out.length) throw '至少填一条转发：设备端口就是 MU300 上服务的端口';
		return out;
	},

	fields: function() {
		var s = this.server.value.trim();
		if (!s) throw '先填服务器地址（你那台服务器的 IP，例如 <服务器地址>）';
		return [ s, this.port.value.trim() || '22', this.user.value.trim() || 'root' ];
	},

	save: function(kind) {
		var f;
		try {
			f = this.fields();
			var list = kind === 'fwd' ? this.collect() : (this.st.forwards && this.st.forwards.length ? this.st.forwards : this.collect());
		} catch (e) { this.note(String(e), true); return Promise.resolve(); }
		return this.act(callSet(f[0], f[1], f[2], list, this.syncUrl.value.trim(), ''), '已保存');
	},

	saveAndSync: function() {
		var f, list;
		try { f = this.fields(); list = this.collect(); }
		catch (e) { this.note(String(e), true); return Promise.resolve(); }
		var self = this;
		this.note('保存并同步中…');
		return callSet(f[0], f[1], f[2], list, this.syncUrl.value.trim(), this.syncToken.value.trim()).then(function(st) {
			if (st && st.error) { self.note('保存失败：' + st.error, true); return; }
			self.update(st || {});
			return callSync().then(function(r) {
				if (r && r.error) { self.note('同步失败：' + r.error, true); return; }
				self.note('已保存并同步到服务器');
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
			self.note((r && r.ok) ? '连接成功：认证和每条转发都被接受' : '连接失败：看“公钥与日志”', !(r && r.ok));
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
		this.pub.textContent = st.pubkey || '（还没有密钥，点“生成密钥”）';
		if (document.activeElement !== this.server) this.server.value = st.server || '';
		if (document.activeElement !== this.port) this.port.value = st.port || 22;
		if (document.activeElement !== this.user) this.user.value = st.user || 'root';
		if (document.activeElement !== this.syncUrl) this.syncUrl.value = st.sync_url || '';
		this.fillRows(st.forwards || []);
	},

	note: function(t, bad) {
		this.msg.textContent = t;
		this.msg.style.color = bad ? '#f28b82' : '#8ab4f8';
	},

	handleSaveApply: null, handleSave: null, handleReset: null
});
