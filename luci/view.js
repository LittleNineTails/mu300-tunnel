'use strict';
'require view';
'require rpc';

/* 服务 > SSH 隧道：一屏看完状态，转发一行一条，服务器/密钥/同步收起来放。 */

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

function h(tag, attrs, kids) { return E(tag, attrs || {}, kids || []); }
function pill(text, cls) { return h('span', { 'style': 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' + (cls || 'background:#e8f0fe;color:#1a56db') }, text); }
function input(attrs) { return E('input', Object.assign({ 'class': 'cbi-input-text' }, attrs || {})); }

return view.extend({
	load: function() {
		return L.resolveDefault(callStatus(), {});
	},

	render: function(st) {
		this.st = st || {};
		this.msg = h('div', { 'id': 'mt-msg', 'style': 'margin:8px 0;font-weight:bold;min-height:1.4em' });
		this.badge = { sw: pill('--'), svc: pill('--'), key: pill('--') };
		this.pub = h('pre', { 'style': 'white-space:pre-wrap;word-break:break-all;font-size:12px;margin:6px 0' }, '');
		this.log = h('pre', { 'style': 'white-space:pre-wrap;max-height:240px;overflow:auto;font-size:12px;margin:6px 0' }, '');
		this.rowBox = h('div', {});
		this.rows = [];

		this.server = input({ 'type': 'text', 'placeholder': '服务器地址', 'value': this.st.server || '' });
		this.port = input({ 'type': 'number', 'min': '1', 'max': '65535', 'value': this.st.port || 22, 'style': 'width:7em' });
		this.user = input({ 'type': 'text', 'placeholder': 'SSH 账号', 'value': this.st.user || 'root' });
		this.syncUrl = input({ 'type': 'text', 'placeholder': 'https://服务器:9443', 'value': this.st.sync_url || '' });
		this.syncToken = input({ 'type': 'password', 'placeholder': this.st.sync_token_set ? '已设置（留空不改）' : '同步密钥' });

		var self = this;

		var statusBar = h('div', { 'style': 'display:flex;gap:22px;flex-wrap:wrap;padding:4px 0 12px' }, [
			h('div', {}, [ h('div', { 'style': 'opacity:.6;font-size:12px' }, '开关'), this.badge.sw ]),
			h('div', {}, [ h('div', { 'style': 'opacity:.6;font-size:12px' }, '服务'), this.badge.svc ]),
			h('div', {}, [ h('div', { 'style': 'opacity:.6;font-size:12px' }, '密钥'), this.badge.key ])
		]);

		var bigButtons = h('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [
			this.button('启用', 'cbi-button-apply', function() { return self.act(callOn(), '已启用'); }),
			this.button('停用', 'cbi-button-reset', function() { return self.act(callOff(), '已停用'); }),
			this.button('重启', 'cbi-button', function() { return self.act(callRestart(), '已重启'); }),
			this.button('测试连接', 'cbi-button', function() { return self.test(); })
		]);

		var addRowBtn = h('button', { 'class': 'cbi-button' }, '＋ 添加');
		addRowBtn.addEventListener('click', function(ev) { ev.preventDefault(); self.addRow(''); });

		var fwdCard = h('div', { 'class': 'cbi-section' }, [
			h('h3', { 'style': 'margin:0 0 4px' }, '转发'),
			h('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:8px' }, '设备端口是 MU300 上服务监听的端口；服务器端口可以留空，留空就用同一个数字。'),
			this.rowBox,
			h('div', { 'style': 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' }, [
				addRowBtn,
				this.button('保存转发', 'cbi-button-apply', function() { return self.save(); })
			])
		]);

		var adv = h('details', { 'style': 'margin-top:14px' }, [
			h('summary', { 'style': 'cursor:pointer;font-weight:bold' }, '服务器与密钥'),
			h('div', { 'style': 'margin-top:10px' }, [
				this.line('服务器', h('div', { 'style': 'display:flex;gap:8px' }, [ this.server, this.port ])),
				this.line('账号', this.user),
				this.line('公钥（加到服务器 authorized_keys）', this.pub),
				h('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0' }, [
					this.button('生成密钥', 'cbi-button', function() { return self.act(callKeygen(), '已生成'); }),
					this.button('保存服务器设置', 'cbi-button-apply', function() { return self.save(true); })
				]),
				h('div', { 'style': 'border-top:1px solid rgba(128,128,128,.25);margin:12px 0 4px' }),
				this.line('同步地址（服务器门户）', this.syncUrl),
				this.line('同步密钥', this.syncToken),
				h('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px' }, [
					this.button('保存并同步到服务器', 'cbi-button-apply', function() { return self.saveAndSync(); })
				])
			])
		]);

		var logBox = h('details', { 'style': 'margin-top:14px' }, [
			h('summary', { 'style': 'cursor:pointer' }, '日志'),
			h('div', { 'style': 'margin-top:8px' }, [
				(function() { var b = h('button', { 'class': 'cbi-button' }, '刷新'); b.addEventListener('click', function(ev) { ev.preventDefault(); self.showLog(); }); return b; })(),
				this.log
			])
		]);

		this.update(this.st);
		this.showLog();

		return h('div', {}, [
			h('h2', { 'style': 'margin-bottom:10px' }, 'SSH 隧道'),
			h('div', { 'class': 'cbi-section' }, [
				h('div', { 'style': 'display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap;align-items:flex-start' }, [
					statusBar, bigButtons
				]),
				this.msg
			]),
			fwdCard,
			adv,
			logBox
		]);
	},

	line: function(label, node) {
		return h('div', { 'style': 'margin:8px 0' }, [
			h('div', { 'style': 'opacity:.6;font-size:12px;margin-bottom:4px' }, label), node
		]);
	},

	makeRow: function(spec) {
		var self = this;
		var p = String(spec || '').split(':');
		var local = input({ 'type': 'number', 'min': '1', 'max': '65535', 'placeholder': '设备端口', 'style': 'width:8em', 'value': p[1] || p[0] || '' });
		var remote = input({ 'type': 'number', 'min': '1', 'max': '65535', 'placeholder': '服务器端口（留空=同设备端口）', 'style': 'width:12em',
			'value': (p[1] && p[0] !== p[1]) ? p[0] : '' });
		var name = input({ 'type': 'text', 'placeholder': '名字（可选）', 'style': 'width:9em', 'value': p[2] || '' });
		var row = { remote: remote, local: local, name: name };
		var del = h('button', { 'class': 'cbi-button cbi-button-remove' }, '删除');
		del.addEventListener('click', function(ev) {
			ev.preventDefault();
			var i = self.rows.indexOf(row);
			if (i >= 0) self.rows.splice(i, 1);
			if (row.el.parentNode) row.el.parentNode.removeChild(row.el);
		});
		row.el = h('div', { 'style': 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, [ local, remote, name, del ]);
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
			var r = String(row.remote.value).trim(), l = String(row.local.value).trim(), n = String(row.name.value).trim();
			if (!r && !l && !n) return;
			if (!/^[0-9]+$/.test(l) || +l < 1 || +l > 65535) throw '设备端口无效：' + l;
			if (r && (!/^[0-9]+$/.test(r) || +r < 1 || +r > 65535)) throw '服务器端口无效：' + r;
			if (n && !/^[A-Za-z0-9._-]{1,24}$/.test(n)) throw '名字只能是字母、数字和 . _ -（≤24）';
			out.push((r || l) + ':' + l + (n ? ':' + n : ''));
		});
		if (!out.length) throw '至少保留一条转发';
		return out;
	},

	save: function(onlyServer) {
		var list;
		try { list = onlyServer ? (this.st.forwards || this.collect()) : this.collect(); }
		catch (e) { this.note(String(e), true); return Promise.resolve(); }
		return this.act(callSet(this.server.value.trim(), this.port.value.trim(), this.user.value.trim(), list,
			this.syncUrl.value.trim(), this.syncToken.value.trim()), '已保存');
	},

	saveAndSync: function() {
		var list;
		try { list = this.collect(); } catch (e) { this.note(String(e), true); return Promise.resolve(); }
		this.note('保存并同步中…');
		return callSet(this.server.value.trim(), this.port.value.trim(), this.user.value.trim(), list,
			this.syncUrl.value.trim(), this.syncToken.value.trim()).then(function(st) {
			if (st && st.error) { this.note('保存失败：' + st.error, true); return; }
			this.update(st || {});
			return callSync().then(function(r) {
				if (r && r.error) { this.note('同步失败：' + r.error, true); return; }
				this.note('已保存并同步到服务器');
			}.bind(this), function() { this.note('同步请求失败', true); }.bind(this));
		}.bind(this), function() { this.note('请求失败', true); }.bind(this));
	},

	button: function(label, cls, fn) {
		var b = h('button', { 'class': 'cbi-button ' + cls }, label);
		b.addEventListener('click', function(ev) {
			ev.preventDefault();
			if (b.disabled) return;
			b.disabled = true;
			Promise.resolve(fn()).then(function() { b.disabled = false; }, function() { b.disabled = false; });
		});
		return b;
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
			self.note((r && r.ok) ? '连接成功：认证和每条转发都被接受' : '连接失败：看下面的日志', !(r && r.ok));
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
		this.badge.sw.textContent = st.enabled ? '开' : '关';
		this.badge.sw.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' +
			(st.enabled ? 'background:#e6f4ea;color:#137333' : 'background:#fce8e6;color:#a50e0e');
		this.badge.svc.textContent = st.service === 'active' ? '运行中' : '未运行';
		this.badge.svc.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;' +
			(st.service === 'active' ? 'background:#e6f4ea;color:#137333' : 'background:#fef7e0;color:#8a6d00');
		this.badge.key.textContent = st.identity_exists ? '已生成' : '未生成';
		this.badge.key.style.cssText = 'display:inline-block;padding:1px 9px;border-radius:99px;font-size:12px;background:#e8f0fe;color:#1a56db';
		this.pub.textContent = st.pubkey || '（还没有密钥，点“生成密钥”）';
		if (document.activeElement !== this.server) this.server.value = st.server || '';
		if (document.activeElement !== this.port) this.port.value = st.port || 22;
		if (document.activeElement !== this.user) this.user.value = st.user || 'root';
		if (document.activeElement !== this.syncUrl) this.syncUrl.value = st.sync_url || '';
		this.fillRows(st.forwards || []);
	},

	note: function(text, bad) {
		this.msg.textContent = text;
		this.msg.style.color = bad ? '#c0392b' : '#1a73e8';
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
