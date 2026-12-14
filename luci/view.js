'use strict';
'require view';
'require rpc';

/* 服务 > SSH 隧道：mu300-tunnel 的配置页。后端是 rpcd 对象 mu300tunnel（luci/rpcd），它只调用
 * /opt/mu300/bin/mu300-tunnel，所以这里的改动和命令行是同一份配置。 */

var callStatus  = rpc.declare({ object: 'mu300tunnel', method: 'status' });
var callLog     = rpc.declare({ object: 'mu300tunnel', method: 'log' });
var callSet     = rpc.declare({ object: 'mu300tunnel', method: 'set', params: [ 'server', 'port', 'user', 'forwards' ] });
var callOn      = rpc.declare({ object: 'mu300tunnel', method: 'on' });
var callOff     = rpc.declare({ object: 'mu300tunnel', method: 'off' });
var callRestart = rpc.declare({ object: 'mu300tunnel', method: 'restart' });
var callTest    = rpc.declare({ object: 'mu300tunnel', method: 'test' });
var callKeygen  = rpc.declare({ object: 'mu300tunnel', method: 'keygen' });

function field(title, node) {
	return E('div', { 'class': 'cbi-value' }, [
		E('label', { 'class': 'cbi-value-title' }, title),
		E('div', { 'class': 'cbi-value-field' }, node)
	]);
}

return view.extend({
	load: function() {
		return L.resolveDefault(callStatus(), {});
	},

	render: function(st) {
		var self = this;
		st = st || {};
		this.rows = [];
		this.msg = E('div', { 'id': 'mt-msg', 'style': 'margin:12px 0;font-weight:bold' });
		this.svc = E('span', {}, '--');
		this.sw = E('span', {}, '--');
		this.key = E('span', {}, '--');
		this.pub = E('pre', { 'style': 'white-space:pre-wrap;word-break:break-all;margin:6px 0' }, '');
		this.log = E('pre', { 'style': 'white-space:pre-wrap;max-height:260px;overflow:auto;margin:6px 0' }, '');
		this.rowBox = E('div', {}, '');

		this.server = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '服务器地址', 'value': st.server || '' });
		this.port = E('input', { 'class': 'cbi-input-text', 'type': 'number', 'min': '1', 'max': '65535', 'value': st.port || 22, 'style': 'width:8em' });
		this.user = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': 'SSH 账号', 'value': st.user || 'root' });

		var addBtn = E('button', { 'class': 'cbi-button' }, '＋ 添加转发');
		addBtn.addEventListener('click', function(ev) { ev.preventDefault(); self.addRow(''); });

		var buttons = E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0' }, [
			this.button('保存', 'cbi-button-apply', function() { return self.save(); }),
			this.button('启用', 'cbi-button-apply', function() { return self.act(callOn(), '已启用'); }),
			this.button('停用', 'cbi-button-reset', function() { return self.act(callOff(), '已停用'); }),
			this.button('重启', 'cbi-button', function() { return self.act(callRestart(), '已重启'); }),
			this.button('测试连接', 'cbi-button', function() { return self.test(); }),
			this.button('生成密钥', 'cbi-button', function() { return self.act(callKeygen(), '已生成新密钥'); })
		]);

		var card = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, '状态'),
			field('开关', this.sw),
			field('服务', this.svc),
			field('密钥', this.key),
			field('公钥（加到服务器的 authorized_keys）', this.pub),
			E('h3', {}, '设置'),
			field('服务器', E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap' }, [ this.server, this.port ])),
			field('账号', this.user),
			field('转发（服务器端口 → 设备端口，可加名字）', E('div', {}, [
				E('div', { 'class': 'cbi-value-description', 'style': 'margin-bottom:6px' },
					'服务器监听 127.0.0.1:服务器端口，流量回到本机 127.0.0.1:设备端口。名字只是给面板和状态显示用。'),
				this.rowBox,
				E('div', { 'style': 'margin-top:8px' }, [ addBtn ])
			])),
			buttons,
			this.msg,
			E('h3', {}, '日志'),
			E('div', {}, [ (function() {
				var b = E('button', { 'class': 'cbi-button' }, '刷新日志');
				b.addEventListener('click', function(ev) { ev.preventDefault(); self.showLog(); });
				return b;
			})() ]),
			this.log
		]);

		this.update(st);
		this.showLog();
		return E('div', {}, [
			E('h2', {}, 'SSH 隧道'),
			E('div', { 'class': 'cbi-section-descr' },
				'设备主动连到服务器，把服务器 127.0.0.1 上的端口送回本机（例如 13080 → 3080 的 DSH，12222 → 22 的 sshd）。' +
				'先填服务器和转发并保存，再“生成密钥”，把公钥那一行（带 permitlisten）加到服务器账号的 authorized_keys，最后“启用”。'),
			card
		]);
	},

	makeRow: function(spec) {
		var self = this;
		var p = String(spec || '').split(':');
		var r = E('input', { 'class': 'cbi-input-text', 'type': 'number', 'min': '1', 'max': '65535',
			'placeholder': '服务器端口', 'style': 'width:9em', 'value': p[0] || '' });
		var l = E('input', { 'class': 'cbi-input-text', 'type': 'number', 'min': '1', 'max': '65535',
			'placeholder': '设备端口', 'style': 'width:9em', 'value': p[1] || '' });
		var n = E('input', { 'class': 'cbi-input-text', 'type': 'text',
			'placeholder': '名字（可选）', 'style': 'width:12em', 'value': p[2] || '' });
		var row = { r: r, l: l, n: n };
		var del = E('button', { 'class': 'cbi-button cbi-button-remove' }, '删除');
		del.addEventListener('click', function(ev) {
			ev.preventDefault();
			var i = self.rows.indexOf(row);
			if (i >= 0) self.rows.splice(i, 1);
			if (row.el.parentNode) row.el.parentNode.removeChild(row.el);
		});
		row.el = E('div', { 'style': 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' },
			[ r, l, n, del ]);
		return row;
	},

	addRow: function(spec) {
		var row = this.makeRow(spec);
		this.rows.push(row);
		this.rowBox.appendChild(row.el);
		return row;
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
			var r = String(row.r.value).trim(), l = String(row.l.value).trim(), n = String(row.n.value).trim();
			if (!r && !l && !n) return;
			if (!/^[0-9]+$/.test(r) || +r < 1 || +r > 65535) throw '服务器端口无效：' + r;
			if (!/^[0-9]+$/.test(l) || +l < 1 || +l > 65535) throw '设备端口无效：' + l;
			if (n && !/^[A-Za-z0-9._-]{1,24}$/.test(n)) throw '名字只能是字母、数字和 . _ -（≤24）';
			out.push(r + ':' + l + (n ? ':' + n : ''));
		});
		if (!out.length) throw '至少保留一条转发';
		return out;
	},

	save: function() {
		var list;
		try { list = this.collect(); } catch (e) { this.note(String(e), true); return Promise.resolve(); }
		return this.act(callSet(this.server.value.trim(), this.port.value.trim(), this.user.value.trim(), list), '已保存');
	},

	button: function(label, cls, fn) {
		var b = E('button', { 'class': 'cbi-button ' + cls }, label);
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
			if (st && st.error) {
				self.note('失败：' + st.error, true);
				return;
			}
			self.update(st || {});
			self.note(okText);
		}, function() {
			self.note('请求失败，管理连接可能断了', true);
		});
	},

	test: function() {
		var self = this;
		return callTest().then(function(r) {
			self.note((r && r.ok) ? '连接成功：认证和每条转发都被接受' : '连接失败：看下面的日志', !(r && r.ok));
		}, function() {
			self.note('请求失败', true);
		});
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
		this.svc.textContent = st.service === 'active' ? '运行中' : '未运行';
		this.key.textContent = st.identity_exists ? '已生成' : '未生成';
		this.pub.textContent = st.pubkey || '（还没有密钥，点“生成密钥”）';
		if (document.activeElement !== this.server) this.server.value = st.server || '';
		if (document.activeElement !== this.port) this.port.value = st.port || 22;
		if (document.activeElement !== this.user) this.user.value = st.user || 'root';
		this.fillRows(st.forwards || []);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
