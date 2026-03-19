#!/bin/bash
# AI Gateway 测试脚本

echo "========================================="
echo "AI Gateway 测试"
echo "========================================="

# 1. 测试页面访问
echo -e "\n1. 测试页面访问..."
curl -s http://127.0.0.1:8080/chat | grep -o "<title>.*</title>"

# 2. 测试工具列表
echo -e "\n2. 测试工具列表 API..."
curl -s http://127.0.0.1:8080/api/tools | head -20

# 3. 测试 Ansible 本地执行
echo -e "\n3. 测试 Ansible 本地执行..."
ansible 172.26.113.96 -i /root/.openclaw/workspace/ansible_inventory.ini -m shell -a "uptime" 2>&1 | tail -2

# 4. 测试 Ansible 远程执行
echo -e "\n4. 测试 Ansible 远程执行 (172.19.33.19)..."
ansible 172.19.33.19 -i /root/.openclaw/workspace/ansible_inventory.ini -m shell -a "free -h | grep Mem" 2>&1 | tail -2

# 5. 测试数据库连接
echo -e "\n5. 测试数据库连接..."
mysql -h172.26.113.96 -uroot -padmin -e "SELECT 1 as test" 2>&1 | tail -2

echo -e "\n========================================="
echo "测试完成！"
echo "========================================="
echo ""
echo "访问地址：http://172.26.113.96:8080/chat"
echo ""
echo "⚠️  需要配置 DASHSCOPE_API_KEY 才能使用大模型："
echo "   export DASHSCOPE_API_KEY=sk-your-key"
echo "   pkill -f ai-gateway.js"
echo "   cd /root/.openclaw/workspace && node ai-gateway.js"
