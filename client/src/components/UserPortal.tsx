import { useState, useEffect } from "react";
import FileUpload from "./FileUpload";
import FileUploadSimple from "./FileUploadSimple";
import { CloudUpload, CheckCircle, Clock, Loader2 } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { User } from '@shared/api-types';

// The verdict card itself is rendered by FileUploadSimple (ResultCard); this page only tracks completion.
type VerificationResult = import('./FileUploadSimple').VerificationResult;

export default function UserPortal() {
  const [verificationResult, setVerificationResult] = useState<VerificationResult | null>(null);
  const [, setLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [verificationSteps, setVerificationSteps] = useState([
    { id: 1, title: "Upload", description: "We receive your document securely and delete it after the check", status: "pending" },
    { id: 2, title: "Analysis", description: "We analyse the file for signs that it was changed after it was issued", status: "pending" },
    { id: 3, title: "Company check", description: "If a result is not clear, our team checks it with the company and other data", status: "pending" },
    { id: 4, title: "Result", description: "You get a clear Genuine or Fake result", status: "pending" }
  ]);
  const { toast } = useToast();

  // Check if user is admin
  const { data: user } = useQuery<User>({
    queryKey: ['/api/auth/user'],
    retry: false
  });
  
  const isAdmin = user?.role === 'admin';

  // Verification is handled by FileUpload component directly

  // Animate verification steps
  const animateVerificationSteps = async () => {
    setLoading(true);
    setCurrentStep(0);
    
    // Reset all steps to pending
    setVerificationSteps(prev => prev.map(step => ({ ...step, status: "pending" })));
    
    // Animate through each step
    for (let i = 0; i < verificationSteps.length; i++) {
      setCurrentStep(i);
      
      // Set current step to processing
      setVerificationSteps(prev => prev.map((step, index) => 
        index === i ? { ...step, status: "processing" } : step
      ));
      
      // Wait for animation
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Set current step to completed
      setVerificationSteps(prev => prev.map((step, index) => 
        index === i ? { ...step, status: "completed" } : step
      ));
      
      // Wait before next step
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    setLoading(false);
  };

  const handleFileUpload = async (file: File) => {
    console.log('UserPortal handleFileUpload - starting verification animation');
    
    // Start the animation - FileUpload component handles verification directly
    await animateVerificationSteps();
  };

  const handleVerificationResult = (result: VerificationResult) => {
    setVerificationResult(result);
  };

  const handleLoading = (isLoading: boolean) => {
    if (!isLoading && verificationResult) {
      // Animation will be handled by animateVerificationSteps
    }
  };

  const handleError = (error: string) => {
    setLoading(false);
    toast({
      title: "Verification Error",
      description: error,
      variant: "destructive"
    });
  };

  return (
    <div>
      {/* Hero Section */}
      <div className="text-center mb-12">
        <h2 className="text-3xl font-bold text-foreground mb-4">Verify Document Authenticity</h2>
        <p className="text-lg text-muted-foreground max-w-3xl mx-auto">
          Upload your document for instant verification against our database of trusted patterns. 
          Our AI-powered system analyzes PDF metadata to detect genuine, edited, or fraudulent documents.
        </p>
      </div>

      {/* Main Verification Section */}
      <div className="grid lg:grid-cols-2 gap-8 mb-12">
        {/* Upload Section */}
        <div className="bg-card rounded-xl shadow-sm border border-border p-8">
          <div className="text-center mb-6">
            <CloudUpload className="h-12 w-12 text-primary mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-foreground mb-2">Upload Document</h3>
            <p className="text-muted-foreground">Drag and drop your PDF file or click to browse</p>
          </div>

          <FileUploadSimple 
            onFileUpload={handleFileUpload}
            onVerificationResult={handleVerificationResult}
            onLoading={handleLoading}
            onError={handleError}
            restrictToOneCheck={!isAdmin}
            isAdmin={isAdmin}
          />
        </div>

        {/* Verification Process */}
        <div className="bg-card rounded-xl shadow-sm border border-border p-8">
          <h3 className="text-xl font-semibold text-foreground mb-6">Verification Process</h3>
          
          <div className="space-y-4">
            {verificationSteps.map((step, index) => (
              <div key={step.id} className="flex items-start space-x-4">
                <div className="flex-shrink-0">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors duration-200 ${
                    step.status === 'completed'
                      ? 'bg-success text-success-foreground'
                      : step.status === 'processing'
                      ? 'bg-info text-info-foreground animate-pulse'
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    {step.status === 'completed' ? (
                      <CheckCircle className="w-5 h-5" />
                    ) : step.status === 'processing' ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Clock className="w-5 h-5" />
                    )}
                  </div>
                </div>
                
                <div className="flex-grow">
                  <div className="flex items-center justify-between">
                    <h4 className={`font-medium transition-colors duration-200 ${
                      step.status === 'completed' ? 'text-success' :
                      step.status === 'processing' ? 'text-info' : 'text-foreground'
                    }`}>
                      {step.title}
                    </h4>
                    {step.status === 'completed' && (
                      <span className="text-success text-sm font-medium animate-in fade-in duration-200">✓ Complete</span>
                    )}
                    {step.status === 'processing' && (
                      <span className="text-info text-sm font-medium animate-pulse">Processing...</span>
                    )}
                  </div>
                  <p className={`text-sm mt-1 transition-colors duration-200 ${
                    step.status === 'completed' ? 'text-success' :
                    step.status === 'processing' ? 'text-info' : 'text-muted-foreground'
                  }`}>
                    {step.description}
                  </p>
                </div>
              </div>
            ))}
          </div>

        </div>
      </div>

    </div>
  );
}
