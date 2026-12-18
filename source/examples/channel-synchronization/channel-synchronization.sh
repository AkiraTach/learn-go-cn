$ go run channel-synchronization.go      
working...done                  

# 如果你把 `<- done` 这行代码从程序中移除，
# 程序可能在 `worker` 完成其工作之前就结束了，
# 甚至在某些情况下，在它开始运行前就结束了。
