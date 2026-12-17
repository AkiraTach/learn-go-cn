# 在后台运行 TCP 服务器。
$ go run tcp-server.go &

# 使用 netcat 发送数据并捕获响应。
$ echo "Hello from netcat" | nc localhost 8090
ACK: HELLO FROM NETCAT
