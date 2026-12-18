---
title: 用户与会话：注册登录、bcrypt、服务端会话、CSRF
description: 密码用 bcrypt 哈希存储，会话存在服务端数据库里，Cookie 只带一个随机 ID；每个会话自带 CSRF 令牌，所有表单 POST 都要过校验。
---

# 用户与会话：注册登录、bcrypt、服务端会话、CSRF

商城的第一道门是账号体系。这一章实现注册、登录、登出，以及支撑它们的服务端会话和 CSRF 防护。设计上坚持两条：**密码永不明文、也不用快速哈希**；**会话状态存在服务端**，浏览器 Cookie 里只有一个无意义的随机 ID。

## 本章目标

- 用 bcrypt 哈希存储密码，登录时用常量时间比较验证
- 服务端会话：随机 ID + 数据库行，Cookie 只带 ID，登出即删行
- 游客会话：未登录访客也发会话，让登录/注册表单能带 CSRF 令牌
- 登录时轮换会话 ID，防会话固定攻击
- CSRF 中间件：所有 POST 校验表单令牌（支付回调除外，第 6 章说明）
- 启动时按环境变量创建管理员账号

## 密码存储：bcrypt

注册时密码经过 bcrypt 哈希再入库：

```go [internal/user/user.go]
func CreateUser(db *sql.DB, username, password, role string) (int64, error) {
	username = strings.TrimSpace(username)
	if len(username) < 3 || len(password) < 6 {
		return 0, errors.New("用户名至少3个字符，密码至少6个字符")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return 0, err
	}
	res, err := db.Exec(`INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)`,
		username, string(hash), role, time.Now().Unix())
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return 0, ErrUsernameTaken
		}
		return 0, err
	}
	return res.LastInsertId()
}
```

bcrypt 是专为密码设计的慢哈希：自带随机盐（每个密码的哈希都不同，彩虹表失效），计算成本可调（`DefaultCost` 为 10，即 2^10 轮迭代），暴力破解一个密码要付出实打实的时间。绝不能用 MD5/SHA256 这类快速哈希存密码——它们的设计目标是快，正好方便攻击者每秒试几十亿次。

用户名唯一性靠数据库 `UNIQUE` 约束保证，插入冲突时把错误翻译成 `ErrUsernameTaken`，handler 再转成友好的中文提示。注意这里没有先查「用户名是否存在」再插入——查和插之间有竞态，两个并发注册同名用户会双双通过检查。让数据库约束做裁判，一次插入定胜负，这个模式在库存扣减（第 3 章）和支付幂等（第 6 章）里还会反复出现。

登录验证：

```go [internal/user/user.go]
func Authenticate(db *sql.DB, username, password string) (*User, error) {
	var u User
	var hash string
	err := db.QueryRow(`SELECT id,username,password_hash,role,created_at FROM users WHERE username=?`,
		strings.TrimSpace(username)).Scan(&u.ID, &u.Username, &hash, &u.Role, &u.CreatedAt)
	if err != nil {
		return nil, ErrBadCredentials
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return nil, ErrBadCredentials
	}
	return &u, nil
}
```

用户不存在和密码错误返回同一个 `ErrBadCredentials`，页面上也只提示「用户名或密码错误」——区分两种情况会泄露「这个用户名已注册」的信息，方便攻击者枚举账号。`CompareHashAndPassword` 内部做常量时间比较，不会通过耗时差异泄露哈希内容。

## 服务端会话

会话是一行数据库记录：

```go [internal/user/session.go]
const CookieName = "session_id"
const sessionTTL = 7 * 24 * time.Hour

type Session struct {
	ID        string
	UserID    *int64
	CSRFToken string
	ExpiresAt int64
}

type ctxKey int

const (
	ctxSession ctxKey = iota
	ctxUser
)

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func CreateSession(db *sql.DB, userID *int64) (*Session, error) {
	s := &Session{
		ID:        randomHex(32),
		UserID:    userID,
		CSRFToken: randomHex(32),
		ExpiresAt: time.Now().Add(sessionTTL).Unix(),
	}
	_, err := db.Exec(`INSERT INTO sessions(id,user_id,csrf_token,expires_at) VALUES(?,?,?,?)`,
		s.ID, userID, s.CSRFToken, s.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return s, nil
}
```

- 会话 ID 是 32 字节密码学随机数（`crypto/rand`）的十六进制串，256 位熵，无法猜测或枚举。注意用的是 `crypto/rand` 而不是 `math/rand`——后者是可预测的伪随机，绝不能用于安全令牌。
- `UserID` 是指针：`nil` 表示游客会话。游客也发会话有两个用处：一是登录/注册表单需要 CSRF 令牌（见下文），二是登录后可以把游客会话换成用户会话。
- 每个会话自带一个独立的 `CSRFToken`，和会话 ID 是两个不同的随机数。
- 有效期 7 天。`GetSession` 读到过期会话会顺手删掉并返回不存在，过期行不会无限堆积（顺带清理，不需要额外的定时任务）。

Cookie 的设置：

```go [internal/user/session.go]
func SetSessionCookie(w http.ResponseWriter, r *http.Request, id string) {
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    id,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https",
		Expires:  time.Now().Add(sessionTTL),
	})
}
```

三个关键属性：`HttpOnly` 让 JavaScript 读不到 Cookie，即使页面有 XSS 也偷不走会话；`SameSite=Lax` 让跨站 POST 请求不带 Cookie，从浏览器层先挡一层 CSRF（但不能替代令牌校验，见下文）；`Secure` 在 HTTPS 时开启（直连 TLS 或反向代理传了 `X-Forwarded-Proto: https`），保证 Cookie 只走加密通道。Cookie 里只有会话 ID，没有用户 ID、没有角色——这些都在服务端查，客户端改不了。

## 会话中间件：每个请求先认人

```go [internal/web/middleware.go]
// SessionMiddleware loads the session cookie, or creates a guest session so
// every form (including login/register) can carry a CSRF token.
func SessionMiddleware(db *sql.DB) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var sess *user.Session
			if c, err := r.Cookie(user.CookieName); err == nil && c.Value != "" {
				sess, _ = user.GetSession(db, c.Value)
			}
			if sess == nil {
				var err error
				sess, err = user.CreateSession(db, nil)
				if err != nil {
					slog.Error("create guest session", "err", err)
					http.Error(w, "server error", http.StatusInternalServerError)
					return
				}
				user.SetSessionCookie(w, r, sess.ID)
			}
			ctx := user.WithSession(r.Context(), sess)
			if sess.UserID != nil {
				if u, err := user.GetByID(db, *sess.UserID); err == nil {
					ctx = user.WithUser(ctx, u)
				}
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}
```

中间件的逻辑：有合法 Cookie 就加载会话；没有或已过期就新建游客会话并下发 Cookie。然后把会话和当前用户（如果已登录）塞进请求 context，后续 handler 用 `user.CurrentUser(r)`、`user.SessionFrom(r)` 取用，不需要层层传参。context 的键用了未导出的类型 `ctxKey`，避免和其他包的键冲突。

登录成功时**轮换会话**：

```go [internal/user/user.go]
func (h *Handler) loginSession(w http.ResponseWriter, r *http.Request, userID int64) {
	if s := SessionFrom(r); s != nil {
		_ = DeleteSession(h.DB, s.ID)
	}
	s, err := CreateSession(h.DB, &userID)
	if err != nil {
		slog.Error("create session", "err", err)
		return
	}
	SetSessionCookie(w, r, s.ID)
}
```

登录前先删掉旧会话（游客会话）再发新的。如果不轮换，攻击者可以先拿一个游客会话 ID 塞给受害者（会话固定攻击），受害者登录后这个 ID 就变成了已登录会话，攻击者直接拿它冒充。轮换后旧 ID 立即失效。登出同样是删行 + 清 Cookie，服务端会话的好处正在于此：注销是即时且彻底的，不像无状态令牌要等过期。

## CSRF 防护：令牌校验

CSRF（跨站请求伪造）攻击是：受害者登录着商城，又访问了攻击者的恶意页面，恶意页面自动向商城发一个 POST（比如提交订单），浏览器会带上商城的 Cookie，服务器以为是用户本人操作。防御办法是要求每个表单带一个攻击者不知道的令牌：令牌存在服务端会话里、渲染进表单隐藏域，提交时比对。

```go [internal/web/middleware.go]
// CSRFMiddleware checks the form token against the session token on every
// POST except the payment callback, which authenticates by signature.
func CSRFMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path != "/payment/callback" {
			sess := user.SessionFrom(r)
			token := r.FormValue("csrf_token")
			if sess == nil || subtle.ConstantTimeCompare([]byte(token), []byte(sess.CSRFToken)) != 1 {
				http.Error(w, "CSRF token invalid", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
```

- 比较用 `subtle.ConstantTimeCompare` 常量时间比较，防止通过响应耗时逐字节猜出令牌。
- 唯一豁免的是 `/payment/callback`：支付回调是支付渠道服务器发来的，没有浏览器会话，靠 HMAC 签名认证（第 6 章）。
- 游客会话让登录/注册表单也能带令牌——登录 CSRF（攻击者用自己的账号把受害者登进去，再让受害者往攻击者账号里填地址、绑支付）同样被挡住。

表单里令牌是一个隐藏域，渲染器统一注入（第 1 章的 `data["CSRF"]`）：

```html [templates/public/login.html]
  <input type="hidden" name="csrf_token" value="{{.CSRF}}">
```

全站每个 POST 表单都有这一行，包括导航栏的登出按钮——登出也是 POST，防止有人用一张图片标签就把用户登出（GET 登出是经典的低级漏洞）。

鉴权中间件只有两个，逻辑直白：

```go [internal/web/middleware.go]
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if user.CurrentUser(r) == nil {
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u := user.CurrentUser(r)
		if u == nil {
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		if u.Role != "admin" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
```

未登录访问受保护页面跳登录页（303）；已登录但不是管理员访问后台返回 403。注意 `RequireAdmin` 查的是数据库里用户的 `Role`，不是 Cookie 里的任何东西——角色判断永远以服务端数据为准。

## 管理员账号的创建

商城没有「第一个注册用户自动成管理员」这种后门。管理员在启动时按环境变量创建：

```go [internal/user/user.go]
func EnsureAdmin(db *sql.DB, username, password string) error {
	if username == "" || password == "" {
		slog.Warn("ADMIN_USERNAME/ADMIN_PASSWORD not set, admin not created")
		return nil
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM users WHERE username=?`, username).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	_, err := CreateUser(db, username, password, "admin")
	if err == nil {
		slog.Info("admin created", "username", username)
	}
	return err
}
```

只在同名用户不存在时创建，之后改环境变量不会覆盖已有密码——避免「改个 env 就重置了管理员密码」的意外。环境变量没设置时只打警告、不创建，商城照常以无管理员状态运行（前台可看，但没人能进后台上架商品）。

## 运行验证

启动服务（沿用第 1 章的命令），然后用 curl 走一遍注册登录。curl 需要保存 Cookie 并从页面里提取 CSRF 令牌：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

# 注册：先 GET 注册页拿到游客会话 Cookie 和令牌
curl -s -c buyer.jar $B/register -o reg.html
T=$(csrf < reg.html)
curl -s -b buyer.jar -c buyer.jar -o /dev/null -w "register: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&username=buyer1&password=buyer123" $B/register
# 预期：register: 303 -> http://127.0.0.1:8080/（注册成功自动登录）

# 错误密码登录
curl -s -c rl.jar $B/login -o l.html
T=$(csrf < l.html)
curl -s -b rl.jar -o /dev/null -w "bad login: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&username=buyer1&password=wrong" $B/login
# 预期：303 -> /login?err=用户名或密码错误

# 不带 CSRF 令牌的 POST 被拒
curl -s -b buyer.jar -o /dev/null -w "no-csrf: %{http_code}\n" -d "sku_id=1&qty=1" $B/cart/add
# 预期：403

# 普通用户访问后台
curl -s -b buyer.jar -o /dev/null -w "buyer /admin: %{http_code}\n" $B/admin
# 预期：403

# 查看 Cookie 属性
curl -s -D - -o /dev/null $B/ | grep -i "set-cookie"
# 预期：包含 HttpOnly 和 SameSite=Lax
```

再确认数据库里存的是 bcrypt 哈希而不是明文：

```bash
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT username, password_hash FROM users').fetchall())
"
# 预期：password_hash 以 \$2a\$10\$ 开头（bcrypt 格式），看不到明文密码
```

## 用到的示例知识点

- [HTTP 服务端](/http-servers)：处理函数与中间件的组合方式
- [上下文](/context)：用 context 在中间件与 handler 之间传会话和用户
- [随机数](/random-numbers)：`crypto/rand` 生成不可预测的会话 ID
- [错误处理](/errors)：哨兵错误 `ErrBadCredentials`、`ErrUsernameTaken` 与 `errors.Is`
- [字符串格式化](/string-formatting)：重定向 URL 的拼装
- [时间](/time)：会话过期时间的计算与比较
- [指针](/pointers)：`UserID *int64` 区分游客与登录用户
- [闭包](/closures)：中间件工厂 `SessionMiddleware(db)` 返回闭包

## 小结

- 密码用 bcrypt 慢哈希存储，登录失败不区分「用户不存在」与「密码错误」
- 会话状态在服务端，Cookie 只有随机 ID，带 HttpOnly、SameSite=Lax、条件 Secure
- 游客也发会话，让登录/注册表单能带 CSRF 令牌；登录时轮换会话 ID 防固定攻击
- CSRF 中间件用常量时间比较校验所有 POST，支付回调靠签名认证豁免
- 管理员按环境变量在启动时创建，只创建一次，不被后续启动覆盖
