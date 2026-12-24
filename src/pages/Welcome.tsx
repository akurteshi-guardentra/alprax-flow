
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Shield, Globe, ArrowRight, QrCode, TrendingUp, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AlpraxBrandHeader } from "@/components/brand/AlpraxLogo";

const Welcome = () => {
  const navigate = useNavigate();

  const features = [
    {
      icon: Shield,
      title: "Encrypted Wallet Keys",
      description: "Your wallet's secret key is encrypted before it is stored",
      gradient: "from-green-500/20 to-emerald-500/20",
      border: "border-green-500/30"
    },
    {
      icon: Globe,
      title: "Built on Stellar",
      description: "Alprax runs on the Stellar network, which is made for cross-border payments",
      gradient: "from-blue-500/20 to-cyan-500/20",
      border: "border-blue-500/30"
    },
    {
      icon: QrCode,
      title: "Receive by QR Code",
      description: "Share your address or a QR code to receive testnet funds",
      gradient: "from-purple-500/20 to-pink-500/20",
      border: "border-purple-500/30"
    }
  ];

  return (
    <div className="min-h-screen modern-gradient relative overflow-hidden">
      {/* Enhanced premium background elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-96 h-96 bg-blue-500/30 rounded-full blur-3xl animate-modern-float"></div>
        <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-purple-500/30 rounded-full blur-3xl animate-modern-float" style={{ animationDelay: '2s' }}></div>
        <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-64 h-64 bg-cyan-500/20 rounded-full blur-2xl animate-modern-pulse"></div>
        <div className="absolute top-20 right-20 w-32 h-32 bg-pink-500/20 rounded-full blur-xl animate-modern-float" style={{ animationDelay: '4s' }}></div>
      </div>

      <div className="relative z-10 container mx-auto px-4 py-8">
        {/* Modern Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col lg:flex-row justify-between items-center mb-16 text-center lg:text-left"
        >
          <div className="flex justify-center w-full lg:w-auto mb-4 lg:mb-0">
            <AlpraxBrandHeader size="lg" className="text-center" />
          </div>
          <div className="flex flex-col sm:flex-row gap-4 justify-center lg:justify-end">
            <Button
              variant="ghost"
              onClick={() => navigate('/login')}
              className="glass-card-hover text-white border-none px-6 py-3 text-center flex items-center justify-center"
            >
              Sign In
            </Button>
            <Button
              onClick={() => navigate('/signup')}
              className="premium-button animate-modern-glow text-center flex items-center justify-center"
            >
              Get Started
              <Sparkles className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </motion.div>

        {/* Hero Section */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="text-center mb-20"
        >
          <div className="inline-flex items-center px-4 py-2 rounded-full glass-card mb-6 mx-auto">
            <Sparkles className="h-4 w-4 text-blue-400 mr-2" />
            <span className="text-white/90 text-sm font-medium">Testnet preview: no real money</span>
          </div>
          
          <h1 className="text-4xl md:text-7xl font-bold text-gradient-modern mb-8 leading-tight text-center">
            Send Money
            <br />
            <span className="bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
              Across Borders
            </span>
          </h1>
          
          <p className="text-xl md:text-2xl text-white/80 mb-12 max-w-3xl mx-auto leading-relaxed text-center">
            Alprax is building simple international payments on Stellar.
            Create an account and try the preview with test funds.
          </p>
          
          <div className="flex flex-col sm:flex-row gap-6 justify-center items-center">
            <Button
              size="lg"
              onClick={() => navigate('/signup')}
              className="premium-button text-lg px-12 py-6 animate-modern-glow flex items-center justify-center"
            >
              Try the Preview
              <ArrowRight className="ml-2 h-6 w-6" />
            </Button>
          </div>
        </motion.div>

        {/* Features Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.8 }}
          className="mb-24"
        >
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-6 text-center">
              Why Choose Alprax Flow?
            </h2>
            <p className="text-xl text-white/80 max-w-2xl mx-auto text-center">
              A simple way to hold and receive funds on Stellar, with sending on the way.
            </p>
          </div>
          
          <div className="grid md:grid-cols-3 gap-8">
            {features.map((feature, index) => (
              <motion.div
                key={index}
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.9 + index * 0.2 }}
                whileHover={{ y: -10 }}
                className="group"
              >
                <Card className={`glass-card modern-shadow h-full bg-gradient-to-br ${feature.gradient} border ${feature.border} group-hover:scale-105 transition-all duration-500`}>
                  <CardContent className="p-8 text-center">
                    <div className="w-20 h-20 mx-auto mb-6 rounded-2xl bg-gradient-to-r from-blue-500/30 to-purple-500/30 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                      <feature.icon className="h-10 w-10 text-white" />
                    </div>
                    <h3 className="text-2xl font-bold text-white mb-4 text-center">
                      {feature.title}
                    </h3>
                    <p className="text-white/80 leading-relaxed text-center">
                      {feature.description}
                    </p>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        </motion.div>

        {/* Final CTA Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.4 }}
          className="text-center"
        >
          <Card className="glass-card modern-shadow-lg">
            <CardContent className="p-16 text-center">
              <TrendingUp className="h-20 w-20 mx-auto mb-8 text-blue-400" />
              <h2 className="text-4xl md:text-5xl font-bold text-white mb-6 text-center">
                Try Alprax on Testnet
              </h2>
              <p className="text-xl text-white/80 mb-12 max-w-3xl mx-auto leading-relaxed text-center">
                Create an account to set up a test wallet and see how Alprax works.
              </p>
              <Button
                size="lg"
                onClick={() => navigate('/signup')}
                className="premium-button text-lg sm:text-xl px-6 sm:px-16 py-8 animate-modern-glow flex items-center justify-center mx-auto"
              >
                Create Free Account
                <ArrowRight className="ml-3 h-6 w-6" />
              </Button>
              <p className="text-white/60 text-sm mt-6 text-center">
                Test funds have no monetary value
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
};

export default Welcome;
