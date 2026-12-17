// `net` 包提供了我们轻松构建 TCP 套接字服务器所需的工具。
package main

import (
	"bufio"
	"fmt"
	"log"
	"net"
	"strings"
)

func main() {

	// `net.Listen` 在给定的网络（TCP）和地址（所有网卡的
	// 8090 端口）上启动服务器。
	listener, err := net.Listen("tcp", ":8090")
	if err != nil {
		log.Fatal("Error listening:", err)
	}

	// 关闭监听器，以便在应用退出时释放端口。
	defer listener.Close()

	// 无限循环，接受新的客户端连接。
	for {
		// 等待一个连接。
		conn, err := listener.Accept()
		if err != nil {
			log.Println("Error accepting conn:", err)
			continue
		}

		// 这里使用一个协程来处理连接，
		// 这样主循环可以继续接受更多连接。
		go handleConnection(conn)
	}
}

// `handleConnection` 处理单个客户端连接，
// 从客户端读取一行文本，并返回一个响应。
func handleConnection(conn net.Conn) {
	// 关闭连接，以便在我们完成与客户端的交互后释放资源。
	defer conn.Close()

	// 使用 `bufio.NewReader` 从连接中读取一行数据
	// （以换行符结尾）。
	reader := bufio.NewReader(conn)
	message, err := reader.ReadString('\n')
	if err != nil {
		log.Printf("Read error: %v", err)
		return
	}

	// 创建并向客户端发回一个响应，
	// 以展示双向通信。
	ackMsg := strings.ToUpper(strings.TrimSpace(message))
	response := fmt.Sprintf("ACK: %s\n", ackMsg)
	_, err = conn.Write([]byte(response))
	if err != nil {
		log.Printf("Server write error: %v", err)
	}
}
