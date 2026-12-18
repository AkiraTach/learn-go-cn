# JSON

Go 提供内建的 JSON 编码解码（序列化反序列化）支持，包括内建及自定义类型与 JSON 数据之间的转化。

```go
package main
```

```go
import (
	"bytes"
	"encoding/json/v2"
	"fmt"
	"strings"
)
```

下面我们将使用这两个结构体来演示自定义类型的编码和解码。

```go
type response1 struct {
	Page   int
	Fruits []string
}
```

只有 `可导出` 的字段才会被 JSON 编码/解码。必须以大写字母开头的字段才是可导出的。

```go
type response2 struct {
	Page   int      `json:"page"`
	Fruits []string `json:"fruits"`
}
```

```go
func main() {
```

首先我们来看一下基本数据类型到 JSON 字符串的编码过程。这是一些原子值的例子。

```go
	bolB, _ := json.Marshal(true)
	fmt.Println(string(bolB))
```

```go
	intB, _ := json.Marshal(1)
	fmt.Println(string(intB))
```

```go
	fltB, _ := json.Marshal(2.34)
	fmt.Println(string(fltB))
```

```go
	strB, _ := json.Marshal("gopher")
	fmt.Println(string(strB))
```

这是一些切片和 map 编码成 JSON 数组和对象的例子。

```go
	slcD := []string{"apple", "peach", "pear"}
	slcB, _ := json.Marshal(slcD)
	fmt.Println(string(slcB))
```

```go
	mapD := map[string]int{"apple": 5, "lettuce": 7}
	mapB, _ := json.Marshal(mapD)
	fmt.Println(string(mapB))
```

JSON 包可以自动的编码你的自定义类型。编码的输出只包含可导出的字段，并且默认使用字段名作为 JSON 数据的键名。

```go
	res1D := &response1{
		Page:   1,
		Fruits: []string{"apple", "peach", "pear"}}
	res1B, _ := json.Marshal(res1D)
	fmt.Println(string(res1B))
```

你可以给结构字段声明标签来自定义编码的 JSON 数据的键名。上面 `Response2` 的定义，就是这种标签的一个例子。

```go
	res2D := &response2{
		Page:   1,
		Fruits: []string{"apple", "peach", "pear"}}
	res2B, _ := json.Marshal(res2D)
	fmt.Println(string(res2B))
```

现在来看看将  JSON 数据解码为 Go 值的过程。这是一个普通数据结构的解码例子。

```go
	byt := []byte(`{"num":6.13,"strs":["a","b"]}`)
```

我们需要提供一个 JSON 包可以存放解码数据的变量。这里的 `map[string]any` 是一个键为 string，值为任意值的 map。

```go
	var dat map[string]any
```

这是实际的解码，以及相关错误的检查。为了简洁起见，我们在这些示例中忽略了错误处理；在实际代码中，你应该始终检查错误并作出相应处理。

```go
	if err := json.Unmarshal(byt, &dat); err != nil {
		panic(err)
	}
	fmt.Println(dat)
```

为了使用解码 map 中的值，我们需要将他们进行适当的类型转换。例如，这里我们将 `num` 的值转换成 `float64` 类型。

```go
	num := dat["num"].(float64)
	fmt.Println(num)
```

访问嵌套的值需要一系列的转化。

```go
	strs := dat["strs"].([]any)
	str1 := strs[0].(string)
	fmt.Println(str1)
```

我们还可以将 JSON 解码为自定义数据类型。这样做的好处是，可以为我们的程序增加附加的类型安全性，并在访问解码后的数据时不需要类型断言。

```go
	str := `{"page": 1, "fruits": ["apple", "peach"]}`
	res := response2{}
	_ = json.Unmarshal([]byte(str), &res)
	fmt.Println(res)
	fmt.Println(res.Fruits[0])
```

在上面例子的标准输出上，我们总是使用 byte 和 string 作为数据和 JSON 表示形式之间的中介。当然，我们也可以直接将 JSON 编码流式传输到`io.Writer`（比如 `os.Stdout`），甚至 HTTP 响应体。

```go
	d := map[string]int{"apple": 5, "lettuce": 7}
	var buf bytes.Buffer
	_ = json.MarshalWrite(&buf, d)
	fmt.Println(buf.String())
```

从 `io.Reader`（比如 `os.Stdin` 或 HTTP 请求体）流式读取，使用 `json.UnmarshalRead`。

```go
	res1 := response2{}
	_ = json.UnmarshalRead(strings.NewReader(str), &res1)
	fmt.Println(res1)
}
```

## 运行

```sh
$ go run json.go
true
1
2.34
"gopher"
["apple","peach","pear"]
{"apple":5,"lettuce":7}
{"Page":1,"Fruits":["apple","peach","pear"]}
{"page":1,"fruits":["apple","peach","pear"]}
map[num:6.13 strs:[a b]]
6.13
a
{1 [apple peach]}
apple
{"apple":5,"lettuce":7}
{1 [apple peach]}
```

至此，我们已经学习了基本的 Go JSON 知识，如果想要获取更多的信息，请查阅 [JSON and Go](https://go.dev/blog/json) 博文和 [JSON 包文档](https://pkg.go.dev/encoding/json/v2)。

## 进阶

- [Web 实战：net/http 第一个 Web 服务](/web/net-http)：JSON 响应的完整处理
- [Web 实战：PostgreSQL 实战](/web/postgresql)：jsonb 类型的查询与索引
