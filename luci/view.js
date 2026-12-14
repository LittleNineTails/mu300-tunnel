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

function row(title, node) {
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
		this.msg = E('div', { 'id': 'mt-msg', 'style': 'margin:12px 0;font-weight:bold' });
		this.svc = E('span', {}, '--');
		this.sw = E('span', {}, '--');
		this.key = E('span', {}, '--');
		this.pub = E('pre', { 'style': 'white-space:pre-wrap;word-break:break-all;margin:6px 0' }, '');
		this.fwdList = E('div', {}, '');
		this.log = E('pre', { 'style': 'white-space:pre-wrap;max-height:260px;overflow:auto;margin:6px 0' }, '');

		this.server = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '服务器地址', 'value': st.server || '' });
		this.port = E('input', { 'class': 'cbi-input-text', 'type': 'number', 'min': '1', 'max': '65535', 'value': st.port || 22, 'style': 'width:8em' });
		this.user = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': 'SSH 账号', 'value': st.user || 'root' });
		this.fwd = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '13080:3080:dsh 12222:22:sshd',
			'value': (st.forwards || []).join(' ') });

		var buttons = E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0' }, [
			this.button('保存', 'cbi-button-apply', function(b) { return self.act(b, callSet(self.server.value.trim(), self.port.value.trim(), self.user.value.trim(), self.fwd.value.trim()), '已保存'); }),
			this.button('启用', 'cbi-button-apply', function(b) { return self.act(b, callOn(), '已启用'); }),
			this.button('停用', 'cbi-button-reset', function(b) { return self.act(b, callOff(), '已停用'); }),
			this.button('重启', 'cbi-button', function(b) { return self.act(b, callRestart(), '已重启'); }),
			this.button('测试连接', 'cbi-button', function(b) { return self.test(b); }),
			this.button('生成密钥', 'cbi-button', function(b) { return self.act(b, callKeygen(), '已生成新密钥'); })
		]);

		var card = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, '状态'),
			row('开关', this.sw),
			row('服务', this.svc),
			row('密钥', this.key),
			row('转发', this.fwdList),
			row('公钥（加到服务器的 authorized_keys）', this.pub),
			E('h3', {}, '设置'),
			row('服务器', this.server),
			row('SSH 端口', this.port),
			row('账号', this.user),
			row('转发（服务器端口:设备端口[:名字]，空格分隔）', this.fwd),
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
				'先在下面填服务器和转发并保存，再“生成密钥”，把公钥那一行（带 permitlisten）加到服务器账号的 authorized_keys，最后“启用”。'),
			card
		]);
	},

	button: function(label, cls, fn) {
		var self = this;
		var b = E('button', { 'class': 'cbi-button ' + cls }, label);
		b.addEventListener('click', function(ev) {
			ev.preventDefault();
			if (b.disabled) return;
			b.disabled = true;
			Promise.resolve(fn(b)).then(function() { b.disabled = false; }, function() { b.disabled = false; });
		});
		return b;
	},

	act: function(btn, promise, okText) {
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

	test: function(btn) {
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
		if (document.activeElement !== this.fwd) this.fwd.value = (st.forwards || []).join(' ');
		var list = st.forwards || [];
		this.fwdList.textContent = '';
		if (!list.length)
			this.fwdList.appendChild(E('span', { 'class': 'cbi-value-description' }, '（还没有转发）'));
		list.forEach(function (f) {
			var p = String(f).split(':');
			this.appendChild(E('div', {}, p[0] + ' → ' + p[1] + (p[2] ? '（' + p[2] + '）' : '')));
		}, this.fwdList);
	},

	note: function(text, bad) {
		this.msg.textContent = text;
		this.msg.style.color = bad ? '#c0392b' : '#2f6feb';
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
